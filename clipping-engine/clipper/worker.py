import json, math, os, shutil
from pathlib import Path
from . import db
from .config import WORK_DIR
from .storage import LocalObjectStore
from .media import probe, run, run_bytes, MediaError
from .highlights import energy_candidates
from .semantic import semantic_candidates
from .diarization import diarize, attach_speakers
from .vision import analyze_video
from .captions import write_ass
from .composition import build_filter

def _download(url: str, target: Path):
    import httpx, ipaddress, socket
    from urllib.parse import urlparse, urljoin
    current=url
    for _ in range(6):
        parsed=urlparse(current)
        if parsed.scheme not in {"http","https"} or not parsed.hostname: raise ValueError("source URL must use public HTTP(S)")
        try:
            addresses={item[4][0] for item in socket.getaddrinfo(parsed.hostname,None)}
            if not addresses or any(not ipaddress.ip_address(addr).is_global for addr in addresses): raise ValueError("source URL resolves to a non-public address")
        except socket.gaierror as exc: raise ValueError("source hostname could not be resolved") from exc
        with httpx.stream("GET",current,follow_redirects=False,timeout=60,headers={"User-Agent":"Mozilla/5.0 (compatible; NovelClipper/1.0; +https://github.com/azizanasirv-max/Novel-Web-Agency-)","Accept":"*/*"}) as response:
            if response.is_redirect:
                location=response.headers.get("location")
                if not location: raise ValueError("redirect has no location")
                current=urljoin(current,location); continue
            response.raise_for_status()
            ctype=response.headers.get("content-type","")
            if "video" not in ctype and "octet-stream" not in ctype and "application/mp4" not in ctype: raise ValueError(f"source URL did not return video/octet-stream content ({ctype})")
            with target.open("wb") as out:
                for chunk in response.iter_bytes(): out.write(chunk)
        return
    raise ValueError("too many redirects while fetching source video")

def _energy(path: Path, duration: float, minimum: float, maximum: float):
    raw=run_bytes(["ffmpeg","-v","error","-i",str(path),"-vn","-ac","1","-ar","8000","-f","s16le","-"],timeout=600)
    import array
    pcm=array.array("h"); pcm.frombytes(raw); values=[]
    for offset in range(0,len(pcm),8000):
        chunk=pcm[offset:offset+8000]
        if chunk: values.append((offset/8000,math.sqrt(sum(x*x for x in chunk)/len(chunk))/32768))
    return energy_candidates(values,duration,minimum,maximum)

def _transcribe(path: Path, language: str | None):
    try:
        from faster_whisper import WhisperModel
    except ImportError: return []
    model=WhisperModel(os.getenv("CLIPPER_WHISPER_MODEL","small"),device=os.getenv("CLIPPER_WHISPER_DEVICE","cpu"),compute_type=os.getenv("CLIPPER_WHISPER_COMPUTE","int8"))
    segments,_=model.transcribe(str(path),language=language,word_timestamps=True,vad_filter=True)
    rows=[]
    for s in segments:
        words=getattr(s,"words",None) or []
        if words:
            for word in words:
                if word.word.strip(): rows.append({"start":float(word.start),"end":float(word.end),"text":word.word.strip()})
        else: rows.append({"start":float(s.start),"end":float(s.end),"text":s.text.strip()})
    return rows

def render_clip(source: Path,target: Path,start: float,end: float,manifest: dict,metadata: dict,vision: dict|None=None,transcript: list[dict]|None=None):
    vision=vision or {"available":False,"faces":[],"protected_regions":[]}; transcript=transcript or []
    width,height=manifest["width"],manifest["height"]; ass_path=None
    if manifest.get("caption_style","basic")!="none" and transcript:
        ass_path=target.parent/(target.stem+".ass")
        write_ass(ass_path,transcript,start,end,width,height,style=manifest.get("caption_theme","bold_pop"),position=manifest.get("caption_position","bottom"),speaker_labels=manifest.get("speaker_labels",True))
    graph,label,layout=build_filter(metadata,vision,manifest,ass_path)
    cmd=["ffmpeg","-y","-ss",f"{start:.3f}","-i",str(source),"-t",f"{max(.1,end-start):.3f}","-filter_complex",graph,"-map",label]
    if metadata["has_audio"]: cmd += ["-map","0:a:0?","-c:a","aac","-b:a","128k"]
    else: cmd += ["-an"]
    cmd += ["-c:v","libx264","-preset","veryfast","-crf","22","-pix_fmt","yuv420p","-movflags","+faststart",str(target)]
    run(cmd,timeout=1800)
    return layout

def process_job(job_id: str,db_path=None,store=None):
    store=store or LocalObjectStore(); job=db.get_job(job_id,db_path)
    if not job: raise ValueError("job not found")
    campaign=db.get_campaign(job["campaign_id"],db_path); manifest=json.loads(campaign["manifest_json"])
    work=WORK_DIR/job_id; work.mkdir(parents=True,exist_ok=True)
    try:
        db.update_job(job_id,status="running",stage="ingesting",progress=.05,path=db_path); source=work/"source.mp4"
        if job["source_asset_id"]:
            asset=db.get_asset(job["source_asset_id"],db_path)
            if not asset: raise ValueError("source asset not found")
            shutil.copyfile(store.path(asset["object_key"]),source)
        else: _download(job["source_url"],source)
        metadata=probe(source); db.update_job(job_id,status="running",stage="analyzing",progress=.15,path=db_path)
        transcript=_transcribe(source,manifest.get("language"))
        diarization=diarize(source) if manifest.get("speaker_identification",False) else {"available":False,"reason":"disabled_no_token_required","segments":[],"speakers":[]}
        if transcript and diarization.get("available"): transcript=attach_speakers(transcript,diarization)
        vision=analyze_video(source,sample_interval=manifest.get("vision_sample_interval",1.5),max_samples=manifest.get("vision_max_samples",180)) if manifest.get("visual_analysis",True) else {"available":False,"reason":"disabled","scene_cuts":[],"faces":[],"protected_regions":[]}
        if transcript:
            candidates=semantic_candidates(transcript,metadata["duration"],manifest["min_clip_seconds"],manifest["max_clip_seconds"],scene_cuts=vision.get("scene_cuts",[])); method="semantic_transcript"
        else:
            candidates=_energy(source,metadata["duration"],manifest["min_clip_seconds"],manifest["max_clip_seconds"]); method="audio_energy_fallback"
        if not candidates: raise ValueError("no candidate segments found; source may be shorter than campaign minimum")
        db.update_job(job_id,status="running",stage="rendering",progress=.4,path=db_path); results=[]
        selected=candidates[:manifest["output_count"]]
        for index,candidate in enumerate(selected,1):
            output=work/f"clip-{index:02d}.mp4"
            clip_transcript=[s for s in transcript if s["end"]>candidate.start and s["start"]<candidate.end]
            layout=render_clip(source,output,candidate.start,candidate.end,manifest,metadata,vision,clip_transcript)
            out_meta=probe(output)
            if out_meta["width"]!=manifest["width"] or out_meta["height"]!=manifest["height"]: raise MediaError("rendered output dimensions do not match campaign")
            with output.open("rb") as stream: key,size=store.put(stream,suffix=".mp4")
            results.append({"object_key":key,"size_bytes":size,"start":candidate.start,"end":candidate.end,"score":candidate.score,"reason":candidate.reason,"composition":layout,"metadata":out_meta})
            db.update_job(job_id,status="running",stage="rendering",progress=.4+.55*index/max(1,len(selected)),path=db_path)
        result={"selection_method":method,"source":metadata,"vision":{"available":vision.get("available"),"scene_cuts":vision.get("scene_cuts",[]),"face_tracks":len(vision.get("faces",[])),"protected_regions":len(vision.get("protected_regions",[]))},"diarization":{"available":diarization.get("available"),"speakers":diarization.get("speakers",[]),"reason":diarization.get("reason")},"clips":results,"warning":None if transcript else "No ASR transcript; audio-energy fallback is not semantic highlight understanding."}
        db.update_job(job_id,status="completed",stage="completed",progress=1,result=result,path=db_path); return result
    except Exception as exc:
        db.update_job(job_id,status="failed",stage="failed",progress=1,error=str(exc)[:2000],path=db_path); raise
