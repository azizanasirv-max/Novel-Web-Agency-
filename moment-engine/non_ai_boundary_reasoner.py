#!/usr/bin/env python3
"""Experimental non-AI linguistic/context boundary reasoner.

Uses deterministic lexical, grammatical-shape, timing and local-context signals only.
No LLM, embedding model, external service, or generated text is used.
"""
from __future__ import annotations
import argparse, json, re
from pathlib import Path
from typing import Any

WORD_RE = re.compile(r"[A-Za-z][A-Za-z'-]*")
STOP = set("""a an the and or but if then so because although while when where who whom which that this these those
i me my mine we us our ours you your yours he him his she her hers it its they them their theirs
is am are was were be been being do does did have has had can could will would should may might must
to of in on at by for from with about as into over after before up down out off not no yes very just
what how why who""".split())
DEPENDENT_START = set("and but because although though while when if unless since whereas which that so then also however".split())
PRONOUN_START = set("he she it they them this that these those there here".split())
WEAK_END = set("and but because although though while when if unless since to of for with at by from about which that who whose".split())
AUX_END = set("is am are was were be been being do does did has have had can could will would should may might must".split())
TERMINAL = re.compile(r'[.!?]["\'”’)]*$')
BAD_ADJACENCIES = {("over","across"),("in","at"),("on","at"),("to","at"),("of","to"),("is","are"),("was","were")}

def words(text: str) -> list[str]:
    return [x.lower() for x in WORD_RE.findall(text)]

def valid_words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    out=[]
    for w in transcript.get("words", []):
        try:
            s,e=float(w["start"]),float(w["end"]); t=str(w.get("text","")).strip()
        except (KeyError,TypeError,ValueError):
            continue
        if s >= 0 and e > s and t:
            out.append({"start":s,"end":e,"text":t})
    if not out:
        for seg in transcript.get("segments", []):
            try: s,e=float(seg["start"]),float(seg["end"]); t=str(seg.get("text","")).strip()
            except (KeyError,TypeError,ValueError): continue
            if s >= 0 and e > s and t:
                out.append({"start":s,"end":e,"text":t})
    out.sort(key=lambda x:(x["start"],x["end"]))
    dedup=[]; seen=set()
    for w in out:
        k=(round(w["start"],3),round(w["end"],3),w["text"])
        if k not in seen: seen.add(k); dedup.append(w)
    return dedup

def make_units(ws: list[dict[str,Any]]) -> list[dict[str,Any]]:
    """Build local utterance units using terminal punctuation, pause and segment-like cadence."""
    groups=[]; cur=[]
    for w in ws:
        if cur and w["start"]-cur[-1]["end"] >= 1.35:
            groups.append(cur); cur=[]
        cur.append(w)
        if TERMINAL.search(w["text"]):
            groups.append(cur); cur=[]
        elif len(cur)>=42:
            groups.append(cur); cur=[]
    if cur: groups.append(cur)
    result=[]
    for g in groups:
        txt=" ".join(x["text"] for x in g).strip()
        result.append({"start":g[0]["start"],"end":g[-1]["end"],"text":txt,
                       "terminal":bool(TERMINAL.search(g[-1]["text"])),"count":len(g)})
    return result

def opening_issues(text: str) -> list[str]:
    toks=words(text); issues=[]
    if not toks: return ["empty_opening"]
    first=toks[0]
    if first in DEPENDENT_START: issues.append("dependent_conjunction_opening")
    if first in PRONOUN_START: issues.append("context_dependent_pronoun_opening")
    if first in {"because","although","though","while","when","if","unless","since","which","that"}:
        issues.append("subordinate_clause_without_main_clause")
    if first in {"a","an","the","my","our","your","his","her","their"} and len(toks)<7:
        issues.append("determiner_led_fragment")
    if first in {"to","of","for","with","at","by","from","into","over","under"}:
        issues.append("prepositional_fragment")
    if len(toks)>=2 and (toks[0],toks[1]) in BAD_ADJACENCIES:
        issues.append("suspicious_word_sequence")
    if len(toks)>=3 and toks[0] in {"he","she","it","they","this","that"} and toks[1] in {"over","across","in","at","on","to","of"}:
        issues.append("pronoun_followed_by_unusual_preposition")
    if len(toks)<4: issues.append("very_short_opening")
    return list(dict.fromkeys(issues))

def ending_issues(text: str, terminal: bool) -> list[str]:
    toks=words(text)
    if not toks: return ["empty_ending"]
    issues=[]
    if not terminal: issues.append("no_terminal_punctuation")
    if toks[-1] in WEAK_END: issues.append("dangling_function_word")
    if toks[-1] in AUX_END: issues.append("auxiliary_at_clip_end")
    return issues

def content_terms(text: str) -> set[str]:
    return {w for w in words(text) if len(w)>3 and w not in STOP and not w.isdigit()}

def lexical_continuity(left: str, right: str) -> float:
    a,b=content_terms(left),content_terms(right)
    if not a or not b: return 0.0
    return len(a & b)/max(1,len(a | b))

def has_context_anchor(current: str, previous: str) -> bool:
    # A simple lexical anchor check, not true coreference resolution.
    a,b=content_terms(current),content_terms(previous)
    return bool(a & b)

def nearest_start(units: list[dict[str,Any]], idx: int, max_back: float=7.5) -> tuple[int,list[str]]:
    issues=opening_issues(units[idx]["text"])
    if not issues or idx==0: return idx,issues
    prev=units[idx-1]
    gap=units[idx]["start"]-prev["end"]
    if gap <= max_back and (has_context_anchor(units[idx]["text"],prev["text"]) or
                            any(x in issues for x in ("dependent_conjunction_opening","context_dependent_pronoun_opening","subordinate_clause_without_main_clause"))):
        return idx-1,issues
    return idx,issues

def refine_one(c: dict[str,Any], units: list[dict[str,Any]], duration: float,
               max_duration: float=90.0, max_extension_each_side: float=12.0) -> dict[str,Any]:
    s,e=float(c["start"]),float(c["end"])
    if s<0 or e<=s or e>duration+0.5: raise ValueError("invalid candidate timestamps")
    first=next((i for i,u in enumerate(units) if u["start"]<=s<=u["end"]),None)
    if first is None:
        first=min(range(len(units)),key=lambda i:abs(units[i]["start"]-s))
    last=next((i for i,u in enumerate(units) if u["start"]<=e<=u["end"]),None)
    if last is None:
        prior=[i for i,u in enumerate(units) if u["end"]<=e]
        last=prior[-1] if prior else first
    original_first,original_last=first,last
    start_reasons=[]
    first,start_reasons=nearest_start(units,first)
    # Never expand a boundary by more than the configured local-context budget.
    if units[original_first]["start"]-units[first]["start"] > max_extension_each_side:
        first=original_first
        start_reasons.append("opening_context_exceeds_extension_budget")
    end_reasons=ending_issues(units[last]["text"],units[last]["terminal"])
    # Extend only to the next adjacent unit when the current ending is structurally open
    # and the next unit is lexically connected. Do not chase punctuation across long speech.
    if end_reasons and last+1<len(units):
        nxt=units[last+1]; gap=nxt["start"]-units[last]["end"]
        extension=nxt["end"]-units[last]["end"]
        continuity=lexical_continuity(units[last]["text"],nxt["text"])
        connected=(gap<=2.2 and (continuity>=0.08 or words(units[last]["text"])[-1:] and words(units[last]["text"])[-1] in WEAK_END))
        if connected and extension<=max_extension_each_side and nxt["end"]-units[first]["start"]<=max_duration:
            last+=1
            end_reasons=[]
    new_s=units[first]["start"]; new_e=units[last]["end"]
    # A long punctuation-free utterance can swallow later speech into one unit.
    # Do not let that force a large silent extension; preserve the candidate edge
    # and require review when the nearest structural boundary is too far away.
    end_extension_reason = None
    if new_e - e > max_extension_each_side:
        new_e = e
        end_extension_reason = "ending_context_exceeds_extension_budget"
    duration_new=new_e-new_s
    included=units[first:last+1]
    txt=" ".join(x["text"] for x in included)
    all_issues=start_reasons+end_reasons
    if end_extension_reason: all_issues.append(end_extension_reason)
    if duration_new>max_duration: all_issues.append("above_maximum_duration")
    if duration_new<s and s-new_s>max_extension_each_side: all_issues.append("start_extension_over_budget")
    if new_e-e>max_extension_each_side: all_issues.append("end_extension_over_budget")
    # Detect abrupt lexical topic discontinuity inside a candidate.
    shifts=[]
    for i in range(first+1,last+1):
        sim=lexical_continuity(units[i-1]["text"],units[i]["text"])
        if sim==0 and len(content_terms(units[i-1]["text"]))>=3 and len(content_terms(units[i]["text"]))>=3:
            shifts.append(i)
    if shifts: all_issues.append("possible_topic_or_context_shift")
    all_issues=list(dict.fromkeys(all_issues))
    return {
      "candidate":c,"original_start":round(s,3),"original_end":round(e,3),
      "start":round(new_s,3),"end":round(new_e,3),"duration":round(duration_new,3),
      "start_adjustment":round(new_s-s,3),"end_adjustment":round(new_e-e,3),
      "text":txt,"unit_count":len(included),
      "reasoning":{
        "opening_signals":start_reasons,"ending_signals":end_reasons,
        "topic_shift_unit_indices":shifts,
        "method":"deterministic_grammar_shape_context_lexical_continuity_and_timing",
        "confidence":"low" if all_issues else "heuristic_pass"
      },
      "validation":{"status":"review" if all_issues else "pass","reasons":all_issues}
    }

def run(discovery:dict[str,Any], transcript:dict[str,Any], baseline:dict[str,Any]) -> dict[str,Any]:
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
        c=x["candidate"]; key=(round(float(c.get("start",-1)),2),round(float(c.get("end",-1)),2))
        old=base_by_key.get(key)
        comparisons.append({
          "candidate_start":c.get("start"),"candidate_end":c.get("end"),
          "baseline_status":old.get("validation",{}).get("status") if old else "not_matched",
          "baseline_reasons":old.get("validation",{}).get("reasons",[]) if old else [],
          "experimental_status":x["validation"]["status"],
          "experimental_reasons":x["validation"]["reasons"],
          "baseline_window":{"start":old.get("start"),"end":old.get("end")} if old else None,
          "experimental_window":{"start":x["start"],"end":x["end"]}
        })
    return {"schema_version":"0.1-experimental","component":"non-ai-semantic-boundary-reasoner",
      "method":"deterministic linguistic and lexical-context heuristics; no AI/ML model",
      "video_id":discovery.get("video_id"),"duration_seconds":duration,
      "candidate_count":len(results),"pass_count":sum(x["validation"]["status"]=="pass" for x in results),
      "review_count":sum(x["validation"]["status"]=="review" for x in results),
      "baseline_candidate_count":baseline.get("candidate_count"),
      "candidates":results,"comparison":comparisons,
      "limitations":["Heuristics are not human grammar understanding or true coreference resolution.",
       "Lexical overlap is a weak topic-continuity proxy and may flag legitimate topic changes.",
       "This is an experiment only; it does not modify or replace the production boundary refiner."]}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--discovery",type=Path,required=True); p.add_argument("--transcript",type=Path,required=True)
    p.add_argument("--baseline",type=Path,required=True); p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    out=run(json.loads(a.discovery.read_text()),json.loads(a.transcript.read_text()),json.loads(a.baseline.read_text()))
    a.output.parent.mkdir(parents=True,exist_ok=True); a.output.write_text(json.dumps(out,indent=2,ensure_ascii=False))
    print(json.dumps({k:out[k] for k in ("video_id","candidate_count","pass_count","review_count","baseline_candidate_count")},indent=2))
    for x in out["comparison"]:
        print(f'{x["candidate_start"]}-{x["candidate_end"]}: baseline={x["baseline_status"]} experimental={x["experimental_status"]} reasons={x["experimental_reasons"]}')
if __name__=="__main__": main()
