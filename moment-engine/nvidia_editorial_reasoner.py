#!/usr/bin/env python3
"""NVIDIA editorial scoring and boundary review for up to twelve moment candidates."""
from __future__ import annotations
import argparse, json, math, os, re, urllib.error, urllib.request
from pathlib import Path
from typing import Any

API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b"
MAX_CANDIDATES = 12
MAX_EDGE_EXTENSION = 12.0
MAX_DURATION = 90.0
SYSTEM = """You are an experienced short-form video editor. Evaluate whether this exact spoken moment is worth publishing as a standalone short.
Judge the full candidate excerpt, not merely its first or last sentence. Do not reward sensational wording without substance.
Score each dimension from 0 to 10:
hook_strength: how quickly the moment earns attention;
standalone_context: whether a new viewer can understand it without missing prior context;
narrative_completeness: whether it develops and reaches a satisfying complete thought;
engagement_potential: specificity, surprise, emotional/intellectual value, and likelihood to provoke a meaningful reaction.
A strong candidate generally has a clear hook, enough context, a coherent payoff, and a natural ending. A clip can be interesting but still fail if it starts mid-sentence or ends mid-thought.
Assess the opening and ending separately. If a boundary is incomplete, choose adjust and propose a minimal earlier start and/or later end using ONLY the supplied word timestamps. Do not extend more than 12 seconds per edge. If the necessary words are absent or uncertain, choose review and preserve the supplied window.
Use keep only when both edges are complete. Never label an edge incomplete and choose keep.
Do not invent transcript words, facts, or timestamps. Do not extend into unrelated material.
Return ONLY a JSON object with exactly these keys:
decision ('keep'|'adjust'|'review'),
hook_strength (integer 0..10),
standalone_context (integer 0..10),
narrative_completeness (integer 0..10),
engagement_potential (integer 0..10),
opening ('complete'|'mid_sentence'|'fragment'|'uncertain'),
ending ('complete'|'mid_sentence'|'fragment'|'uncertain'),
start (number), end (number), reason (short non-empty string)."""

def _words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    raw = transcript.get("words") or []
    if not raw:
        raw = [w for seg in transcript.get("segments", []) for w in seg.get("words", [])]
    out = []
    for w in raw:
        try:
            s, e, t = float(w["start"]), float(w["end"]), str(w["text"]).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if math.isfinite(s) and math.isfinite(e) and s >= 0 and e > s and t:
            out.append({"start": s, "end": e, "text": t})
    return sorted(out, key=lambda w: (w["start"], w["end"]))

def _candidate_text(candidate: dict[str, Any], words: list[dict[str, Any]], padding: float = 12.0) -> tuple[str, list[dict[str, Any]]]:
    s, e = float(candidate["start"]), float(candidate["end"])
    excerpt = [w for w in words if w["end"] >= s-padding and w["start"] <= e+padding]
    return " ".join(w["text"] for w in excerpt), excerpt

def _nearest(value: float, words: list[dict[str, Any]], side: str, tolerance: float = 0.30):
    choices = [w["start"] if side == "start" else w["end"] for w in words]
    if not choices:
        return None
    best = min(choices, key=lambda x: abs(x-value))
    return best if abs(best-value) <= tolerance else None

def _parse(content: str) -> dict[str, Any]:
    if not isinstance(content, str) or not content.strip():
        raise ValueError("empty_response")
    cleaned = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", content.strip(), flags=re.I)
    obj = json.loads(cleaned)
    required = {"decision","hook_strength","standalone_context","narrative_completeness","engagement_potential","opening","ending","start","end","reason"}
    if not isinstance(obj, dict) or set(obj) != required:
        raise ValueError("response_keys_mismatch")
    if obj["decision"] not in {"keep","adjust","review"}:
        raise ValueError("invalid_decision")
    if obj["opening"] not in {"complete","mid_sentence","fragment","uncertain"} or obj["ending"] not in {"complete","mid_sentence","fragment","uncertain"}:
        raise ValueError("invalid_edge_classification")
    for key in ("hook_strength","standalone_context","narrative_completeness","engagement_potential"):
        value = obj[key]
        if isinstance(value, bool) or not isinstance(value, (int,float)) or not math.isfinite(value) or not 0 <= value <= 10:
            raise ValueError("invalid_score:" + key)
    for key in ("start","end"):
        if isinstance(obj[key], bool) or not isinstance(obj[key], (int,float)) or not math.isfinite(obj[key]):
            raise ValueError("invalid_timestamp:" + key)
    if obj["start"] < 0 or obj["end"] <= obj["start"] or not str(obj["reason"]).strip():
        raise ValueError("invalid_window_or_reason")
    return obj

def _request(api_key: str, payload: dict[str, Any], timeout: int = 150) -> tuple[dict[str, Any], dict[str, Any]]:
    body = {
        "model": MODEL,
        "messages": [{"role":"system","content":SYSTEM},{"role":"user","content":json.dumps(payload,ensure_ascii=False,separators=(",",":"))}],
        "temperature": 0.1, "max_tokens": 900,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type":"json_object"}
    }
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode("utf-8"),
        headers={"Authorization":"Bearer "+api_key,"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8",errors="replace")[:800]
        raise RuntimeError(f"NVIDIA HTTP {exc.code}: {detail}") from exc
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("NVIDIA response has no choices")
    choice = choices[0]
    if choice.get("finish_reason") != "stop":
        raise ValueError("non_terminal_finish_reason:"+str(choice.get("finish_reason")))
    result = _parse((choice.get("message") or {}).get("content"))
    return result, {"model":data.get("model"),"response_id":data.get("id"),"usage":data.get("usage",{}),"finish_reason":choice.get("finish_reason")}

def evaluate(discovery: dict[str, Any], transcript: dict[str, Any], api_key: str,
             max_candidates: int = MAX_CANDIDATES, baseline: dict[str, Any] | None = None) -> dict[str, Any]:
    if not api_key:
        raise ValueError("NVIDIA_API_KEY is missing")
    words = _words(transcript)
    if not words:
        raise ValueError("Transcript contains no valid word-level timestamps")
    candidates = sorted(discovery.get("candidates",[]),
                        key=lambda c: float(c.get("combined_score",c.get("score",0)) or 0), reverse=True)[:max_candidates]
    baseline_by_key = {}
    for item in (baseline or {}).get("ranked_candidates", []):
        original = item.get("candidate", {})
        try:
            baseline_by_key[(round(float(original["start"]), 2), round(float(original["end"]), 2))] = item
        except (KeyError, TypeError, ValueError):
            continue
    if not candidates:
        raise ValueError("Discovery contains no candidates")
    output = {"schema_version":"1.0","provider":"NVIDIA NIM","model":MODEL,
              "candidate_limit":max_candidates,"requested_count":len(candidates),
              "success_count":0,"error_count":0,"results":[],"token_usage":{"prompt_tokens":0,"completion_tokens":0,"total_tokens":0}}
    for index,candidate in enumerate(candidates,1):
        repaired = baseline_by_key.get((round(float(candidate["start"]), 2), round(float(candidate["end"]), 2)), {})
        s,e=float(repaired.get("start",candidate["start"])),float(repaired.get("end",candidate["end"]))
        current_window = dict(candidate, start=s, end=e)
        text, excerpt = _candidate_text(current_window,words)
        if not text:
            output["error_count"] += 1
            output["results"].append({"candidate":candidate,"status":"error","error":"no_transcript_excerpt"})
            continue
        payload = {"discovery_candidate_window":{"start":float(candidate["start"]),"end":float(candidate["end"])},
                   "candidate_window_to_assess":{"start":s,"end":e,"duration":round(e-s,3)},
                   "candidate_transcript":text,
                   "timestamped_context":[{"start":round(w["start"],2),"end":round(w["end"],2),"text":w["text"]} for w in excerpt],
                   "instruction":"Score the candidate_window_to_assess (already repaired by the deterministic transcript engine), not the raw discovery window. Check both edges and only adjust if a genuine defect remains."}
        try:
            answer,diag = _request(api_key,payload)
            decision = answer["decision"]
            new_s,new_e=s,e
            validation=[]
            if decision == "adjust":
                snapped_s = _nearest(float(answer["start"]),excerpt,"start")
                snapped_e = _nearest(float(answer["end"]),excerpt,"end")
                if snapped_s is None or snapped_e is None:
                    decision="review"; validation.append("suggested_boundary_not_near_word_timestamp")
                else:
                    new_s,new_e=snapped_s,snapped_e
                    if new_s < s-MAX_EDGE_EXTENSION or new_e > e+MAX_EDGE_EXTENSION:
                        decision="review"; validation.append("suggested_extension_exceeds_12_seconds")
                    if new_s > s+0.05 or new_e < e-0.05:
                        decision="review"; validation.append("adjustment_shrinks_original_window")
                    if new_e-new_s < 8 or new_e-new_s > MAX_DURATION:
                        decision="review"; validation.append("adjusted_duration_outside_8_to_90_seconds")
                    if answer["opening"] in {"mid_sentence","fragment"} and new_s >= s-0.05:
                        decision="review"; validation.append("incomplete_opening_not_extended_earlier")
                    if answer["ending"] in {"mid_sentence","fragment"} and new_e <= e+0.05:
                        decision="review"; validation.append("incomplete_ending_not_extended_later")
            if decision == "keep" and (answer["opening"] != "complete" or answer["ending"] != "complete"):
                decision="review"; validation.append("keep_conflicts_with_edge_classification")
            if decision != "adjust":
                new_s,new_e=s,e
            dims = [answer[k] for k in ("hook_strength","standalone_context","narrative_completeness","engagement_potential")]
            editorial_score = round(10*(0.25*dims[0]+0.20*dims[1]+0.25*dims[2]+0.30*dims[3]),2)
            usage=diag.get("usage") or {}
            for key in output["token_usage"]:
                output["token_usage"][key] += int(usage.get(key,0) or 0)
            output["success_count"] += 1
            output["results"].append({
                "candidate":candidate,"status":"valid","decision":decision,
                "start":round(new_s,3),"end":round(new_e,3),
                "opening":answer["opening"],"ending":answer["ending"],
                "subscores":{k:answer[k] for k in ("hook_strength","standalone_context","narrative_completeness","engagement_potential")},
                "editorial_score":editorial_score,"reason":str(answer["reason"])[:600],
                "validation_reasons":validation,"api":diag})
            print(f"[NVIDIA] {index}/{len(candidates)} {decision} editorial={editorial_score:.1f}/100",flush=True)
        except Exception as exc:
            output["error_count"] += 1
            output["results"].append({"candidate":candidate,"status":"error","error":str(exc)[:1000]})
            print(f"[NVIDIA] {index}/{len(candidates)} ERROR: {exc}",flush=True)
    return output

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--discovery",type=Path,required=True)
    p.add_argument("--transcript",type=Path,required=True)
    p.add_argument("--output",type=Path,required=True)
    p.add_argument("--max-candidates",type=int,default=MAX_CANDIDATES)
    p.add_argument("--min-success",type=int,default=5)
    a=p.parse_args()
    if not 1 <= a.max_candidates <= MAX_CANDIDATES:
        p.error("max-candidates must be between 1 and 12")
    result=evaluate(json.loads(a.discovery.read_text()),json.loads(a.transcript.read_text()),
                    os.environ.get("NVIDIA_API_KEY",""),a.max_candidates)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    a.output.write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding="utf-8")
    print(json.dumps({k:result[k] for k in ("requested_count","success_count","error_count","token_usage")},indent=2))
    if result["success_count"] < a.min_success:
        raise SystemExit(f"Only {result['success_count']} valid NVIDIA assessments; need at least {a.min_success}.")
if __name__=="__main__":
    main()
