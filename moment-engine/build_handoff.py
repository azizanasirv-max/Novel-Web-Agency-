#!/usr/bin/env python3
"""Package only the highest-ranked boundary-passed moments for OpenShorts V2."""
import argparse, json, re
from pathlib import Path

def sentences(text):
    return [x.strip() for x in re.split(r"(?<=[.!?])\s+",text.strip()) if x.strip()]

def build_handoff(discovery, refined, transcript, source_video="downloads/source-video.mp4", clip_count=5):
    duration=float(discovery.get("duration_seconds") or refined.get("duration_seconds") or 0)
    if duration<=0: raise ValueError("A positive source duration is required")
    if discovery.get("video_id") and refined.get("video_id") and discovery["video_id"]!=refined["video_id"]:
        raise ValueError("Discovery and boundary-refinement video IDs do not match")
    eligible=[]
    for item in refined.get("refined_candidates",[]):
        validation=item.get("validation") or {}
        start,end=float(item.get("start",-1)),float(item.get("end",-1))
        if validation.get("status")=="pass" and 0<=start<end<=duration+.1 and 8<=end-start<=90:
            eligible.append(item)
    eligible.sort(key=lambda x:float((x.get("candidate") or {}).get("combined_score",(x.get("candidate") or {}).get("score",0))),reverse=True)
    selected=eligible[:clip_count]
    if len(selected)!=clip_count:
        raise ValueError(f"Only {len(selected)} candidates passed boundary validation; {clip_count} required. Refusing to force weak clips.")
    clips=[]
    for rank,item in enumerate(selected,1):
        text=str(item.get("text","")).strip(); parts=sentences(text)
        if not parts: raise ValueError(f"Rank {rank} has no complete transcript text")
        start,end=float(item["start"]),float(item["end"]); candidate=item.get("candidate") or {}
        score=float(candidate.get("combined_score",candidate.get("score",0)))
        semantic=candidate.get("semantic_matches") or {}
        signal=max(semantic,key=semantic.get) if semantic else "semantic"
        replay=(candidate.get("replay_evidence") or {}).get("score")
        replay_text=f" Replay evidence score: {float(replay):.3f}." if replay is not None else " Replay evidence unavailable."
        title=parts[0]
        if len(title)>76: title=title[:73].rsplit(" ",1)[0].rstrip(" ,;:")+"…"
        clips.append({
          "clip_id":f"clip_{rank:02d}","rank":rank,"source_video":source_video,
          "source_start_seconds":round(start,3),"source_end_seconds":round(end,3),"duration_seconds":round(end-start,3),
          "title":title,"opening_quote":parts[0],"ending_quote":parts[-1],
          "editorial_reason":f"Ranked by transcript-based {signal} signal; combined relevance score {score:.3f}.{replay_text}",
          "final_score":round(score,4),
          "boundary_validation":{"status":"pass","method":"Moment Engine timestamped Whisper sentence, confidence and non-overlap validation","opening_complete":True,"ending_complete":True,"notes":"Passed deterministic boundary, duration, confidence and non-overlap checks."},
          "render":{"engine":"OpenShorts Reframe V2","aspect_ratio":"9:16","input_is_source_segment":True}
        })
    return {
      "schema_version":"1.0","component":"moment-engine-to-openshorts-handoff","status":"ready",
      "source_video":source_video,"source_duration_seconds":round(duration,3),
      "selection_limit":clip_count,"selected_count":len(clips),
      "editorial_authority":"Moment Engine transcript and replay evidence ranking",
      "transcription_source":{"provider":"Whisper","artifact_run_id":None,"word_count":int(transcript.get("word_count") or len(transcript.get("words") or [])),"language":transcript.get("language")},
      "clips":clips
    }

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--discovery",type=Path,required=True); p.add_argument("--refined",type=Path,required=True)
    p.add_argument("--transcript",type=Path,required=True); p.add_argument("--source-video",default="downloads/source-video.mp4")
    p.add_argument("--clip-count",type=int,default=5); p.add_argument("--output",type=Path,default=Path("openshorts-handoff.json"))
    a=p.parse_args()
    if not 1<=a.clip_count<=5: p.error("--clip-count must be between 1 and 5")
    result=build_handoff(json.loads(a.discovery.read_text()),json.loads(a.refined.read_text()),json.loads(a.transcript.read_text()),a.source_video,a.clip_count)
    a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print(f"[Handoff] Ready: {result['selected_count']} validated clips for OpenShorts V2.")
    for c in result["clips"]: print(f"#{c['rank']} {c['source_start_seconds']:.2f}-{c['source_end_seconds']:.2f}s {c['title']}")
    return 0
if __name__=="__main__": raise SystemExit(main())
