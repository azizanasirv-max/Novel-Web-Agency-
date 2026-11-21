from dataclasses import dataclass
import re

@dataclass
class Candidate:
    start: float
    end: float
    score: float
    reason: str

def transcript_candidates(segments: list[dict], duration: float, minimum: float, maximum: float) -> list[Candidate]:
    """Create coherent speech windows; rank by lexical density and expressive punctuation."""
    words = []
    for segment in segments:
        text = str(segment.get("text","")).strip()
        start, end = float(segment.get("start",0)), float(segment.get("end",0))
        if text and end > start:
            words.append((start,end,text))
    candidates=[]
    for i,(start,_,_) in enumerate(words):
        end=start
        pieces=[]
        for _,word_end,text in words[i:]:
            if word_end-start > maximum: break
            end=word_end; pieces.append(text)
            if end-start >= minimum:
                joined=" ".join(pieces)
                lexical=len(re.findall(r"\b\w+\b",joined))
                punctuation=sum(joined.count(c) for c in "!?")
                density=lexical/max(end-start,1)
                score=min(1.0, density/3.0 + punctuation*0.04)
                candidates.append(Candidate(max(0,start-1.2),min(duration,end+0.8),score,"transcript_window"))
                break
    return rank_candidates(candidates)

def energy_candidates(samples: list[tuple[float,float]], duration: float, minimum: float, maximum: float):
    """Fallback windows from normalized RMS activity samples."""
    if not samples: return []
    width=max(1.0, min(maximum, max(minimum, 30.0)))
    scored=[]
    for start, energy in samples:
        end=min(duration,start+width)
        if end-start >= minimum:
            scored.append(Candidate(max(0,start),end,float(energy),"audio_energy_fallback"))
    return rank_candidates(scored)

def rank_candidates(candidates: list[Candidate], limit=100):
    ordered=sorted(candidates,key=lambda c:c.score,reverse=True)
    chosen=[]
    for item in ordered:
        if any(min(item.end,c.end)-max(item.start,c.start) > 0.55*min(item.end-item.start,c.end-c.start) for c in chosen):
            continue
        chosen.append(item)
        if len(chosen)>=limit: break
    return sorted(chosen,key=lambda c:c.start)
