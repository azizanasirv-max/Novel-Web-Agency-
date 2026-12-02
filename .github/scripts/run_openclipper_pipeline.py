#!/usr/bin/env python3
"""YouTube -> local Whisper highlights -> OpenClipper native tracking -> 9:16 MP4."""
import argparse, json, os, subprocess, sys
from pathlib import Path
from faster_whisper import WhisperModel

sys.path.insert(0,str(Path(__file__).resolve().parent))
from run_ai_clipper import sha256_file, select_highlights, write_clip_captions

def main():
    p=argparse.ArgumentParser()
    p.add_argument("source")
    p.add_argument("--num-clips",type=int,default=5)
    p.add_argument("--analyzer",required=True)
    a=p.parse_args()
    if not 1<=a.num_clips<=10:raise SystemExit("--num-clips must be 1–10.")
    source=Path(a.source).resolve()
    if not source.is_file():raise SystemExit(f"Missing source video: {source}")
    Path("output/whisper-cache").mkdir(parents=True,exist_ok=True)
    cache=Path("output/whisper-cache/transcript.json")
    digest=sha256_file(source); transcript=None
    if cache.exists():
        try:
            c=json.loads(cache.read_text(encoding="utf-8"))
            if c.get("source_sha256")==digest:transcript=c["transcript"]
        except Exception:pass
    if transcript is None:
        model_name=os.getenv("LOCAL_WHISPER_MODEL","base")
        print(f"[Whisper] Local transcription model={model_name}",flush=True)
        model=WhisperModel(model_name,device="cpu",compute_type="int8")
        segments,info=model.transcribe(str(source),beam_size=3,vad_filter=True,condition_on_previous_text=False)
        seg=[{"start":float(s.start),"end":float(s.end),"text":(s.text or "").strip()} for s in segments]
        if not seg:raise SystemExit("Whisper returned no speech segments.")
        transcript={"duration":float(getattr(info,"duration",0)) or seg[-1]["end"],"segments":seg,"language":getattr(info,"language",None)}
        cache.write_text(json.dumps({"source_sha256":digest,"transcript":transcript},ensure_ascii=False,indent=2),encoding="utf-8")
    print("[Selector] Selecting coherent speech passages...",flush=True)
    selected,candidates=select_highlights(transcript,a.num_clips)
    highlights={"source_video":str(source),"transcription":{"engine":"faster-whisper-local","language":transcript.get("language"),"segments":transcript["segments"],"duration":transcript["duration"]},"selection":{"engine":"local-transcript-scoring","candidates":candidates,"selected":selected}}
    Path("output/highlights.json").write_text(json.dumps(highlights,ensure_ascii=False,indent=2),encoding="utf-8")
    Path("output/native-analysis").mkdir(parents=True,exist_ok=True)
    for i,clip in enumerate(selected):
        dest=Path("output/native-analysis")/f"analysis_{i:02d}.json"
        print(f"[OpenClipper] Native analysis {i+1}/{len(selected)} ({clip['start_time']:.2f}s–{clip['end_time']:.2f}s)",flush=True)
        subprocess.run([a.analyzer,str(source),str(clip["start_time"]),str(clip["end_time"]),str(dest)],check=True)
        if not dest.is_file() or dest.stat().st_size<100:raise SystemExit(f"Native analyzer produced no valid JSON for clip {i+1}.")
    plans=Path("output/visual-plans.json")
    subprocess.run([sys.executable,".github/scripts/openclipper_prepare.py","--source",str(source),"--analysis-dir","output/native-analysis","--highlights","output/highlights.json","--output-dir","output/clip-sources","--plans",str(plans)],check=True)
    Path("clips").mkdir(exist_ok=True)
    for i,clip in enumerate(selected):
        clip_source=Path("output/clip-sources")/f"source_{i+1:02d}.mp4"
        duration=float(clip["end_time"])-float(clip["start_time"])
        captions=Path("clips")/f"captions_{i+1:02d}.srt"
        output=Path("clips")/f"short_{i+1:02d}.mp4"
        write_clip_captions(transcript["segments"],clip,captions)
        print(f"[Render] {i+1}/{len(selected)} {clip['title'][:80]}",flush=True)
        subprocess.run([sys.executable,".github/scripts/smart_reframe.py","--input",str(clip_source),"--output",str(output),"--start","0","--end",f"{duration:.3f}","--plan",str(plans),"--clip-index",str(i),"--captions",str(captions),"--crf","19","--preset","veryfast"],check=True)
    if len(list(Path("clips").glob("short_*.mp4")))!=len(selected):raise SystemExit("Rendered clip count does not match selected clip count.")
    print(f"[Complete] {len(selected)} clips rendered and validated at 1080x1920.",flush=True)

if __name__=="__main__":main()
