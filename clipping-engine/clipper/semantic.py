"""Niche-agnostic semantic highlight ranking with deterministic, inspectable signals."""
from dataclasses import dataclass
import re
from .highlights import Candidate, rank_candidates

HOOK_TERMS={"why","how","what","secret","mistake","never","best","worst","truth","actually","imagine","watch","here's","heres","finally"}
PAYOFF_TERMS={"because","therefore","result","so","that's why","thats why","which means","in the end","finally","turns out"}
EMOTION_TERMS={"amazing","incredible","crazy","insane","shocking","beautiful","terrible","love","hate","surprised","wow","unbelievable"}
FILLER={"um","uh","you know","kind of","sort of","like","basically","literally"}
def _words(text): return re.findall(r"[\w']+", text.lower())
def _signal(text):
    words=_words(text); low=text.lower()
    if not words: return 0.0
    unique=len(set(words))/max(1,len(words))
    hook=any(term in low for term in HOOK_TERMS)
    payoff=any(term in low for term in PAYOFF_TERMS)
    emotion=sum(1 for term in EMOTION_TERMS if term in low)
    question="?" in text
    exclaim="!" in text
    filler=sum(1 for term in FILLER if term in low)
    numeric=bool(re.search(r"\b\d+(?:\.\d+)?%?\b",text))
    # Reward specific, complete and expressive language; penalize filler-heavy fragments.
    return min(1.0,0.22*min(1,len(words)/18)+0.18*unique+0.17*hook+0.18*payoff+
               0.08*min(1,emotion/2)+0.05*question+0.04*exclaim+0.08*numeric-
               0.07*min(1,filler/3))
def semantic_candidates(segments, duration, minimum, maximum, limit=100, scene_cuts=None):
    """Rank complete transcript windows using hook/context/payoff, pace, novelty and speaker turns."""
    clean=[]
    for s in segments:
        text=str(s.get("text","")).strip()
        start,end=float(s.get("start",0)),float(s.get("end",0))
        if text and end>start and start<duration:
            clean.append({**s,"start":max(0,start),"end":min(duration,end),"text":text})
    clean.sort(key=lambda s:s["start"])
    candidates=[]
    for i in range(len(clean)):
        selected=[]; start=clean[i]["start"]
        for s in clean[i:]:
            if s["end"]-start>maximum: break
            selected.append(s)
            end=s["end"]
            if end-start < minimum: continue
            text=" ".join(x["text"] for x in selected)
            words=_words(text)
            if len(words)<8: continue
            first=_signal(selected[0]["text"])
            last=_signal(selected[-1]["text"])
            whole=_signal(text)
            speakers={x.get("speaker_id") for x in selected if x.get("speaker_id")}
            turns=max(0,len(speakers)-1)
            duration_s=max(1,end-start)
            pace=min(1,len(words)/duration_s/2.8)
            completeness=0.15 if re.search(r"[.!?][\"')\]]?$",selected[-1]["text"]) else 0
            # A coherent opening plus a later payoff is stronger than a dense arbitrary window.
            payoff=0.2 if any(t in text.lower() for t in PAYOFF_TERMS) else 0
            cuts=scene_cuts or []
            boundary=min([abs(c-start) for c in cuts]+[abs(c-end) for c in cuts]+[99])
            scene_bonus=.05 if boundary<1.25 else 0
            score=min(1.0,0.40*whole+0.18*first+0.12*last+0.10*pace+payoff+completeness+min(.08,turns*.04)+scene_bonus)
            reason="semantic_hook_payoff" + (";scene_boundary" if scene_bonus else "") + (f";speakers={len(speakers)}" if speakers else "")
            candidates.append(Candidate(max(0,start-0.6),min(duration,end+0.45),score,reason))
            break
    return rank_candidates(candidates,limit=limit)
