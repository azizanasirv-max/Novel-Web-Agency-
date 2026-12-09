#!/usr/bin/env python3
"""Experimental non-AI sentence-boundary repair focused on intelligible clip cuts.

It does not penalize a clip merely for omitting earlier context or beginning with a
pronoun. It repairs cuts that land inside a transcript sentence and flags only
unresolved sentence fragments / unsafe long extensions.
"""
from __future__ import annotations
import argparse, json, re
from pathlib import Path
from typing import Any

WORD_RE = re.compile(r"[A-Za-z][A-Za-z'-]*")
TERMINAL = re.compile(r'[.!?]["\'”’)]*$')
WEAK_END = set("and but because although though while when if unless since to of for with at by from about which that who whose".split())
AUX_END = set("is am are was were be been being do does did has have had can could will would should may might must".split())
DEPENDENT_START = set("because although though while when if unless since which that".split())

def words(text: str) -> list[str]:
    return [x.lower() for x in WORD_RE.findall(text)]

def valid_words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    out=[]
    for w in transcript.get("words", []):
        try:
            s,e=float(w["start"]),float(w["end"]); t=str(w.get("text","")).strip()
        except (KeyError,TypeError,ValueError):
            continue
        if s>=0 and e>s and t: out.append({"start":s,"end":e,"text":t})
    if not out:
        for seg in transcript.get("segments",[]):
            try: s,e=float(seg["start"]),float(seg["end"]); t=str(seg.get("text","")).strip()
            except (KeyError,TypeError,ValueError): continue
            if s>=0 and e>s and t: out.append({"start":s,"end":e,"text":t})
    out.sort(key=lambda x:(x["start"],x["end"]))
    clean=[]; seen=set()
    for w in out:
        key=(round(w["start"],3),round(w["end"],3),w["text"])
        if key not in seen: seen.add(key); clean.append(w)
    return clean

def make_units(ws: list[dict[str,Any]]) -> list[dict[str,Any]]:
    """Use actual transcript punctuation and meaningful pauses; never split by word count."""
    groups=[]; cur=[]
    for w in ws:
        if cur and w["start"]-cur[-1]["end"] >= 1.05:
            groups.append(cur); cur=[]
        cur.append(w)
        if TERMINAL.search(w["text"]):
            groups.append(cur); cur=[]
    if cur: groups.append(cur)
    return [{"start":g[0]["start"],"end":g[-1]["end"],
             "text":" ".join(x["text"] for x in g),
             "terminal":bool(TERMINAL.search(g[-1]["text"])),
             "last_word":words(g[-1]["text"])[-1] if words(g[-1]["text"]) else ""}
            for g in groups]

def _unit_at(units: list[dict[str,Any]], timestamp: float, side: str) -> int | None:
    # At an exact sentence boundary, a start belongs to the following unit;
    # an end belongs to the preceding unit. Avoid the previous unit stealing it.
    if side == "start":
        for i,u in enumerate(units):
            if u["start"] - 0.05 <= timestamp < u["end"] - 0.02:
                return i
        for i,u in enumerate(units):
            if abs(timestamp-u["start"]) <= 0.08:
                return i
    else:
        for i,u in enumerate(units):
            if u["start"] + 0.02 < timestamp <= u["end"] + 0.05:
                return i
        for i,u in enumerate(units):
            if abs(timestamp-u["end"]) <= 0.08:
                return i
    return None

def _opening_fragment(unit: dict[str,Any]) -> bool:
    toks=words(unit["text"])
    if not toks: return True
    # Only syntactically strong dependent-clause openers; ordinary pronouns and
    # conversational lead-ins ("I remember", "he said", "this is") are acceptable.
    return toks[0] in DEPENDENT_START

def _ending_fragment(unit: dict[str,Any]) -> bool:
    toks=words(unit["text"])
    return bool(toks and (toks[-1] in WEAK_END or toks[-1] in AUX_END))

def _intelligibility_flags(text: str) -> list[str]:
    toks=words(text)
    flags=[]
    # Narrow malformed sequences observed in real candidate transcripts.
    # Do not reject ordinary pronoun-led sentences such as "I remember..." or "He said...".
    if len(toks)>=3 and toks[0] in {"he","she","it","they","this","that"} and toks[1] in {"over","across","in","at","on","to","of"}:
        flags.append("possible_missing_verb_in_opening")
    if len(toks)>=2 and toks[0]=="lets" and toks[1] in {"when","because","although","while","if"}:
        flags.append("broken_conversational_transition")
    return flags

def refine_one(c:dict[str,Any], units:list[dict[str,Any]], duration:float,
               max_duration:float=90.0, max_extension_each_side:float=12.0)->dict[str,Any]:
    s,e=float(c["start"]),float(c["end"])
    if s<0 or e<=s or e>duration+0.5: raise ValueError("invalid candidate timestamps")
    start_idx=_unit_at(units,s,"start")
    end_idx=_unit_at(units,e,"end")
    start_reasons=[]; end_reasons=[]
    new_s=s; new_e=e

    # If the timestamp falls inside a sentence, rewind to its actual beginning.
    if start_idx is not None:
        u=units[start_idx]
        if s-u["start"]>0.35:
            delta=s-u["start"]
            if delta<=max_extension_each_side:
                new_s=u["start"]; start_reasons.append("start_was_mid_sentence_rewound")
            else:
                start_reasons.append("mid_sentence_opening_exceeds_safe_extension")
        elif _opening_fragment(u) and start_idx>0:
            prev=units[start_idx-1]; gap=u["start"]-prev["end"]
            delta=s-prev["start"]
            if gap<=1.6 and delta<=max_extension_each_side:
                new_s=prev["start"]; start_reasons.append("dependent_clause_joined_to_nearby_main_clause")
            else:
                start_reasons.append("dependent_clause_opening_unresolved")

    # If the end timestamp cuts through a sentence, include its completion where safe.
    if end_idx is not None:
        u=units[end_idx]
        if e < u["end"]-0.35:
            delta=u["end"]-e
            if delta<=max_extension_each_side and u["end"]-new_s<=max_duration:
                new_e=u["end"]; end_reasons.append("end_was_mid_sentence_extended")
            else:
                end_reasons.append("mid_sentence_ending_exceeds_safe_extension")
        elif _ending_fragment(u) and end_idx+1<len(units):
            nxt=units[end_idx+1]; gap=nxt["start"]-u["end"]
            delta=nxt["end"]-e
            if gap<=1.6 and delta<=max_extension_each_side and nxt["end"]-new_s<=max_duration:
                new_e=nxt["end"]; end_reasons.append("unfinished_phrase_extended_to_next_utterance")
            else:
                end_reasons.append("unfinished_ending_unresolved")

    # Do not create a false "topic shift" warning: topic changes and missing lead-in
    # context are not boundary defects unless they leave a syntactically cut sentence.
    duration_new=new_e-new_s
    # Compose the selected transcript text before applying intelligibility checks.
    selected=[u["text"] for u in units if u["end"]>=new_s and u["start"]<=new_e]
    text=" ".join(selected)
    issues=start_reasons+end_reasons
    issues.extend(_intelligibility_flags(text))
    if duration_new>max_duration: issues.append("above_maximum_duration")
    if duration_new<=0: issues.append("invalid_refined_duration")
    status="review" if any(x.endswith("_unresolved") or x.endswith("_exceeds_safe_extension") or x in {"above_maximum_duration","possible_missing_verb_in_opening","broken_conversational_transition"} for x in issues) else "pass"
    return {"candidate":c,"original_start":round(s,3),"original_end":round(e,3),
      "start":round(new_s,3),"end":round(new_e,3),"duration":round(duration_new,3),
      "start_adjustment":round(new_s-s,3),"end_adjustment":round(new_e-e,3),
      "text":text,"unit_count":len(selected),
      "reasoning":{"opening_signals":start_reasons,"ending_signals":end_reasons,
        "method":"timestamp_to_sentence_alignment_and_limited_fragment_repair",
        "confidence":"review_required" if status=="review" else "boundary_aligned"},
      "validation":{"status":status,"reasons":issues}}

def run(discovery:dict[str,Any], transcript:dict[str,Any], baseline:dict[str,Any])->dict[str,Any]:
    duration=float(discovery.get("duration_seconds") or transcript.get("duration_seconds") or 0)
    units=make_units(valid_words(transcript))
    if duration<=0 or not units: raise ValueError("missing source duration or transcript units")
    results=[refine_one(c,units,duration) for c in discovery.get("candidates",[])]
    base_items=baseline.get("refined_candidates",[])
    base_by_key={}
    for x in base_items:
        c=x.get("candidate",{})
        base_by_key[(round(float(c.get("start",-1)),2),round(float(c.get("end",-1)),2))]=x
    comparisons=[]
    for x in results:
        c=x["candidate"]; old=base_by_key.get((round(float(c.get("start",-1)),2),round(float(c.get("end",-1)),2)))
        comparisons.append({"candidate_start":c.get("start"),"candidate_end":c.get("end"),
          "baseline_status":old.get("validation",{}).get("status") if old else "not_matched",
          "baseline_reasons":old.get("validation",{}).get("reasons",[]) if old else [],
          "experimental_status":x["validation"]["status"],"experimental_reasons":x["validation"]["reasons"],
          "baseline_window":{"start":old.get("start"),"end":old.get("end")} if old else None,
          "experimental_window":{"start":x["start"],"end":x["end"]}})
    return {"schema_version":"0.2-experimental","component":"non-ai-sentence-boundary-repair",
      "method":"deterministic timestamp-to-sentence alignment; no AI/ML model",
      "video_id":discovery.get("video_id"),"duration_seconds":duration,
      "candidate_count":len(results),"pass_count":sum(x["validation"]["status"]=="pass" for x in results),
      "review_count":sum(x["validation"]["status"]=="review" for x in results),
      "baseline_candidate_count":baseline.get("candidate_count"),"candidates":results,"comparison":comparisons,
      "limitations":["Transcript punctuation errors can still misstate sentence boundaries.",
        "Long pauses may separate conversational turns; the engine does not infer missing context.",
        "It intentionally does not flag a clip solely for omitting an earlier contextual phrase."]}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--discovery",type=Path,required=True); p.add_argument("--transcript",type=Path,required=True)
    p.add_argument("--baseline",type=Path,required=True); p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    out=run(json.loads(a.discovery.read_text()),json.loads(a.transcript.read_text()),json.loads(a.baseline.read_text()))
    a.output.parent.mkdir(parents=True,exist_ok=True); a.output.write_text(json.dumps(out,indent=2,ensure_ascii=False))
    print(json.dumps({k:out[k] for k in ("video_id","candidate_count","pass_count","review_count","baseline_candidate_count")},indent=2))
    for x in out["comparison"]:
        print(f'{x["candidate_start"]}-{x["candidate_end"]}: baseline={x["baseline_status"]} experimental={x["experimental_status"]} {x["experimental_reasons"]}')
if __name__=="__main__": main()
