"""Optional pyannote speaker diarization. Never fabricates speaker identities when unavailable."""
import os
def diarize(path):
    token=os.getenv("HF_TOKEN") or os.getenv("HUGGINGFACE_TOKEN")
    if not token: return {"available":False,"reason":"HF_TOKEN is not configured","speakers":[],"segments":[]}
    try:
        from pyannote.audio import Pipeline
    except ImportError:
        return {"available":False,"reason":"install the optional diarization extra","speakers":[],"segments":[]}
    pipeline=None
    errors=[]
    for kwargs in ({"token":token},{"use_auth_token":token}):
        try:
            pipeline=Pipeline.from_pretrained("pyannote/speaker-diarization-3.1",**kwargs)
            break
        except Exception as exc: errors.append(str(exc))
    if pipeline is None:
        return {"available":False,"reason":"pyannote model access/setup failed: "+errors[-1][:300],"speakers":[],"segments":[]}
    result=pipeline(str(path))
    annotation=getattr(result,"speaker_diarization",result)
    rows=[]
    for turn,_,speaker in annotation.itertracks(yield_label=True):
        rows.append({"start":float(turn.start),"end":float(turn.end),"speaker_id":str(speaker)})
    return {"available":True,"reason":None,"speakers":sorted({r["speaker_id"] for r in rows}),"segments":rows}
def attach_speakers(segments, diarization):
    rows=diarization.get("segments",[])
    output=[]
    for segment in segments:
        midpoint=(float(segment["start"])+float(segment["end"]))/2
        matches=[r for r in rows if r["start"]<=midpoint<=r["end"]]
        item=dict(segment)
        item["speaker_id"]=max(matches,key=lambda r:min(r["end"],segment["end"])-max(r["start"],segment["start"]))["speaker_id"] if matches else None
        output.append(item)
    return output
