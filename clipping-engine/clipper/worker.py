import json, math, os, shutil, subprocess, tempfile
from pathlib import Path
from . import db
from .config import WORK_DIR
from .storage import LocalObjectStore
from .media import probe, run, run_bytes, MediaError
from .highlights import transcript_candidates, energy_candidates, Candidate
from .layout import choose_layout

def _download(url: str, target: Path):
    import httpx, ipaddress, socket
    from urllib.parse import urlparse, urljoin
    current=url
    for _ in range(6):
        parsed=urlparse(current)
        if parsed.scheme not in {"http","https"} or not parsed.hostname:
            raise ValueError("source URL must use public HTTP(S)")
        try:
            addresses={item[4][0] for item in socket.getaddrinfo(parsed.hostname,None)}
            if not addresses or any(not ipaddress.ip_address(addr).is_global for addr in addresses):
                raise ValueError("source URL resolves to a non-public address")
        except socket.gaierror as exc:
            raise ValueError("source hostname could not be resolved") from exc
        with httpx.stream("GET",current,follow_redirects=False,timeout=60) as response:
            if response.is_redirect:
                location=response.headers.get("location")
                if not location: raise ValueError("redirect has no location")
                current=urljoin(current,location)
                continue
            response.raise_for_status()
            ctype=response.headers.get("content-type","")
            if "video" not in ctype and "octet-stream" not in ctype and "application/mp4" not in ctype:
                raise ValueError(f"source URL did not return video/octet-stream content ({ctype})")
            with target.open("wb") as out:
                for chunk in response.iter_bytes():
                    out.write(chunk)
        return
    raise ValueError("too many redirects while fetching source video")

def _energy(path: Path, duration: float, minimum: float, maximum: float):
    # FFmpeg extracts a low-rate mono PCM signal; RMS is calculated in fixed 1s bins.
    raw=run_bytes(["ffmpeg","-v","error","-i",str(path),"-vn","-ac","1","-ar","8000","-f","s16le","-"],timeout=600)
    import array
    pcm=array.array("h"); pcm.frombytes(raw)
    step=8000
    values=[]
    for offset in range(0,len(pcm),step):
        chunk=pcm[offset:offset+step]
        if not chunk: continue
        rms=math.sqrt(sum(x*x for x in chunk)/len(chunk))/32768
        values.append((offset/step,rms))
    return energy_candidates(values,duration,minimum,maximum)

def _transcribe(path: Path, language: str | None):
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return []
    model_name=os.getenv("CLIPPER_WHISPER_MODEL","small")
    model=WhisperModel(model_name,device=os.getenv("CLIPPER_WHISPER_DEVICE","cpu"),
                       compute_type=os.getenv("CLIPPER_WHISPER_COMPUTE","int8"))
    segments,_=model.transcribe(str(path),language=language,word_timestamps=True,vad_filter=True)
    return [{"start":s.start,"end":s.end,"text":s.text} for s in segments]

def render_clip(source: Path, target: Path, start: float, end: float, manifest: dict, metadata: dict):
    w,h=manifest["width"],manifest["height"]
    layout=choose_layout(metadata["width"],metadata["height"],w,h)
    duration=max(0.1,end-start)
    # Full source is scaled to fit on a blurred canvas; this intentionally avoids destructive center crops.
    if layout["mode"]=="fit_blurred_background":
        vf=f"split=2[bg][fg];[bg]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},boxblur=24:2[blur];[fg]scale={w}:{h}:force_original_aspect_ratio=decrease[fit];[blur][fit]overlay=(W-w)/2:(H-h)/2,setsar=1"
    else:
        vf=f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1"
    cmd=["ffmpeg","-y","-ss",f"{start:.3f}","-i",str(source),"-t",f"{duration:.3f}","-vf",vf,
         "-c:v","libx264","-preset","veryfast","-crf","22","-pix_fmt","yuv420p"]
    if metadata["has_audio"]: cmd += ["-c:a","aac","-b:a","128k"]
    else: cmd += ["-an"]
    cmd += ["-movflags","+faststart",str(target)]
    run(cmd,timeout=1800)

def process_job(job_id: str, db_path=None, store=None):
    store=store or LocalObjectStore()
    job=db.get_job(job_id,db_path)
    if not job: raise ValueError("job not found")
    campaign=db.get_campaign(job["campaign_id"],db_path)
    manifest=json.loads(campaign["manifest_json"])
    work=WORK_DIR/job_id; work.mkdir(parents=True,exist_ok=True)
    try:
        db.update_job(job_id,status="running",stage="ingesting",progress=0.05,path=db_path)
        source=work/"source.mp4"
        if job["source_asset_id"]:
            asset=db.get_asset(job["source_asset_id"],db_path)
            if not asset: raise ValueError("source asset not found")
            shutil.copyfile(store.path(asset["object_key"]),source)
        else:
            _download(job["source_url"],source)
        metadata=probe(source)
        db.update_job(job_id,status="running",stage="analyzing",progress=0.2,path=db_path)
        segments=_transcribe(source,manifest.get("language"))
        if segments:
            candidates=transcript_candidates(segments,metadata["duration"],manifest["min_clip_seconds"],manifest["max_clip_seconds"])
            selection_method="transcript"
        else:
            candidates=_energy(source,metadata["duration"],manifest["min_clip_seconds"],manifest["max_clip_seconds"])
            selection_method="audio_energy_fallback"
        if not candidates: raise ValueError("no candidate segments found; source may be shorter than the campaign minimum")
        db.update_job(job_id,status="running",stage="rendering",progress=0.45,path=db_path)
        results=[]
        for index,candidate in enumerate(candidates[:manifest["output_count"]],1):
            output=work/f"clip-{index:02d}.mp4"
            render_clip(source,output,candidate.start,candidate.end,manifest,metadata)
            # Validate output independently before making it available.
            out_meta=probe(output)
            if out_meta["width"]!=manifest["width"] or out_meta["height"]!=manifest["height"]:
                raise MediaError("rendered output dimensions do not match campaign")
            key,size=store.put(output.open("rb"),suffix=".mp4")
            results.append({"object_key":key,"size_bytes":size,"start":candidate.start,"end":candidate.end,
                            "score":candidate.score,"reason":candidate.reason,"metadata":out_meta})
            db.update_job(job_id,status="running",stage="rendering",progress=0.45+0.45*index/min(len(candidates[:manifest["output_count"]]),1),path=db_path)
        result={"selection_method":selection_method,"source":metadata,"clips":results,
                "warning":"Audio-energy fallback is not semantic highlight understanding." if selection_method!="transcript" else None}
        db.update_job(job_id,status="completed",stage="completed",progress=1,result=result,path=db_path)
        return result
    except Exception as exc:
        db.update_job(job_id,status="failed",stage="failed",progress=1,error=str(exc)[:2000],path=db_path)
        raise
