import argparse, json
from pathlib import Path
from .schemas import CampaignManifest
from .worker import render_clip
from .media import probe
from .highlights import transcript_candidates
from .worker import _transcribe, _energy

def main():
    parser=argparse.ArgumentParser(description="Run the universal clipping pipeline on a local source file.")
    parser.add_argument("--source",required=True)
    parser.add_argument("--manifest",required=True)
    parser.add_argument("--output",default="clip-output")
    args=parser.parse_args()
    manifest=CampaignManifest.model_validate_json(Path(args.manifest).read_text()).model_dump()
    source=Path(args.source); metadata=probe(source); output=Path(args.output); output.mkdir(parents=True,exist_ok=True)
    segments=_transcribe(source,manifest.get("language"))
    candidates=transcript_candidates(segments,metadata["duration"],manifest["min_clip_seconds"],manifest["max_clip_seconds"]) if segments else _energy(source,metadata["duration"],manifest["min_clip_seconds"],manifest["max_clip_seconds"])
    if not candidates: raise SystemExit("No candidate segments found")
    results=[]
    for index,candidate in enumerate(candidates[:manifest["output_count"]],1):
        target=output/f"clip-{index:02d}.mp4"
        render_clip(source,target,candidate.start,candidate.end,manifest,metadata)
        results.append({"file":str(target),"start":candidate.start,"end":candidate.end,"score":candidate.score})
    (output/"clips.json").write_text(json.dumps({"source":metadata,"clips":results},indent=2))
    print(json.dumps({"clips":results},indent=2))

if __name__=="__main__": main()
