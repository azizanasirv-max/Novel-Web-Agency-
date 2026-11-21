import json, subprocess
from pathlib import Path

class MediaError(RuntimeError): pass

def run(command: list[str], timeout=3600):
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise MediaError(result.stderr[-3000:] or "media command failed")
    return result.stdout

def run_bytes(command: list[str], timeout=3600) -> bytes:
    result = subprocess.run(command, capture_output=True, timeout=timeout)
    if result.returncode:
        error=result.stderr.decode("utf-8", errors="replace")
        raise MediaError(error[-3000:] or "media command failed")
    return result.stdout

def probe(path: Path) -> dict:
    raw = run(["ffprobe","-v","error","-show_format","-show_streams","-of","json",str(path)], timeout=120)
    data = json.loads(raw)
    video = next((s for s in data.get("streams",[]) if s.get("codec_type")=="video"),None)
    audio = next((s for s in data.get("streams",[]) if s.get("codec_type")=="audio"),None)
    if not video: raise MediaError("source has no video stream")
    duration = float(data.get("format",{}).get("duration") or video.get("duration") or 0)
    if duration <= 0: raise MediaError("could not determine source duration")
    return {"duration":duration,"width":int(video["width"]),"height":int(video["height"]),
            "fps":video.get("avg_frame_rate"),"has_audio":audio is not None,
            "video_codec":video.get("codec_name"),"audio_codec":audio.get("codec_name") if audio else None}
