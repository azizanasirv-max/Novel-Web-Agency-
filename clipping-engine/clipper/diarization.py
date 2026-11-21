"""Token-free speaker diarization policy.

The optional gated pyannote model is removed. The preview does not request or read
Hugging Face credentials. If a compatible local diarization adapter supplies speaker
segments, attach_speakers maps them to words; otherwise speaker_id remains null.
"""
def diarize(path):
    return {"available":False,"reason":"speaker diarization disabled: no gated model or Hugging Face token is required","speakers":[],"segments":[]}

def attach_speakers(segments, diarization):
    rows=diarization.get("segments",[])
    output=[]
    for segment in segments:
        start=float(segment["start"]); end=float(segment["end"])
        midpoint=(start+end)/2
        matches=[row for row in rows if float(row["start"])<=midpoint<=float(row["end"])]
        item=dict(segment)
        if matches:
            best=max(matches,key=lambda row:max(0.0,min(float(row["end"]),end)-max(float(row["start"]),start)))
            item["speaker_id"]=best.get("speaker_id")
        else:
            item["speaker_id"]=None
        output.append(item)
    return output
