"""Token-free speaker diarization policy.

The previous pyannote integration required gated Hugging Face model access and a token.
This build intentionally does not download gated weights or ask for HF credentials.
For the preview test, speaker identification is disabled; transcript words remain usable
for semantic highlight scoring and captions. Unknown speaker labels remain null.
"""
def diarize(path):
    return {"available":False,"reason":"speaker diarization disabled: no gated model or Hugging Face token is required","speakers":[],"segments":[]}

def attach_speakers(segments, diarization):
    return [{**segment,"speaker_id":None} for segment in segments]
