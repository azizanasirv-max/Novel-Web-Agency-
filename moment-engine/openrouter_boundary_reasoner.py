#!/usr/bin/env python3
"""Isolated NVIDIA NIM boundary-reasoning experiment; never modifies production outputs."""
from __future__ import annotations
import argparse, json, os, re, time, urllib.error, urllib.request
from pathlib import Path
from typing import Any

API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b"
REQUEST_COMPLETION_CAP = 2048
SAFE_INPUT_ESTIMATE = 7000
EDGE_CONTEXT_SECONDS = 18.0

SYSTEM = """You are a strict spoken-language clip-boundary editor.
Evaluate the CURRENT CLIP WINDOW supplied in the user payload, not the raw
discovery window. The current window is the previous refiner output when one
exists. Preserve that window unless you identify a real boundary defect.

A good opening must be independently understandable: do not begin halfway
through a sentence, clause, or thought; do not leave a dangling conjunction,
pronoun, or dependent phrase. A natural complete conversational sentence is
acceptable even if earlier conversation exists. Do not add unrelated setup.
A good ending must finish the current sentence or coherent thought. Do not cut
off a clause or leave a clear continuation unfinished. Do not extend into a
new unrelated sentence or topic merely to add context.

Assess opening and ending independently. If opening is mid_sentence or
fragment, choose ADJUST and move start earlier to include the missing words
from the SAME thought. If ending is mid_sentence or fragment, choose ADJUST
and move end later to finish the SAME thought. Use only supplied word
timestamps. Keep changes minimal and normally within 12 seconds per edge.
If the needed words are absent, ambiguous, or require a larger change, choose
REVIEW and preserve the current window. Choose KEEP only when BOTH edges are
complete. Never label an edge mid_sentence/fragment and choose KEEP.
For ADJUST, the returned timestamp(s) must actually change in the required
direction: start earlier for an incomplete opening and/or end later for an
incomplete ending. Do not shrink a clip to hide a boundary defect.

Do not alter a good edge to fix unrelated overlap, clip duration, or content
selection problems. Do not invent transcript text. Return one JSON object
with exactly these keys:
decision ('keep'|'adjust'|'review'), start (number), end (number),
opening ('complete'|'mid_sentence'|'fragment'|'uncertain'),
ending ('complete'|'mid_sentence'|'fragment'|'uncertain'),
reason (short non-empty string)."""

def load_words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    raw = transcript.get("words") or []
    if not raw:
        for seg in transcript.get("segments", []):
            raw.extend(seg.get("words", []))
    out = []
    for w in raw:
        try:
            s, e, t = float(w["start"]), float(w["end"]), str(w["text"]).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if s >= 0 and e > s and t:
            out.append({"start": s, "end": e, "text": t})
    return sorted(out, key=lambda x: (x["start"], x["end"]))

def estimate_tokens(value: str) -> int:
    return max(1, (len(value.encode("utf-8")) + 2) // 3)

def build_prompt(candidate: dict[str, Any], words: list[dict[str, Any]],
                 baseline: dict[str, Any], max_input: int):
    # Assess the prior refiner's output, not the raw discovery proposal.
    try:
        current_start = float(baseline.get("start", candidate["start"]))
        current_end = float(baseline.get("end", candidate["end"]))
    except (TypeError, ValueError):
        current_start, current_end = float(candidate["start"]), float(candidate["end"])
    discovery_start, discovery_end = float(candidate["start"]), float(candidate["end"])
    opening = [w for w in words if w["end"] >= current_start-EDGE_CONTEXT_SECONDS and w["start"] <= current_start+EDGE_CONTEXT_SECONDS]
    ending = [w for w in words if w["end"] >= current_end-EDGE_CONTEXT_SECONDS and w["start"] <= current_end+EDGE_CONTEXT_SECONDS]
    def render(items):
        return "\\n".join(f'{w["start"]:.2f}\\t{w["end"]:.2f}\\t{w["text"]}' for w in items)
    excerpt = "OPENING EDGE\\n" + render(opening) + "\\n\\nENDING EDGE\\n" + render(ending)
    payload = {
        "discovery_candidate_window": {"start": discovery_start, "end": discovery_end},
        "current_clip_window_to_assess": {"start": current_start, "end": current_end},
        "previous_refiner_status": baseline.get("validation", {}).get("status"),
        "previous_refiner_reasons": baseline.get("validation", {}).get("reasons", []),
        "transcript_excerpt": excerpt,
        "instruction": (
            "Assess current_clip_window_to_assess, not discovery_candidate_window. "
            "KEEP only if both edges are complete. For an incomplete opening, move "
            "start earlier to include the same thought. For an incomplete ending, "
            "move end later to finish the same thought. If uncertain or outside "
            "available context/safety limits, REVIEW and preserve the current window. "
            "Return valid JSON matching the required schema."
        )
    }
    if estimate_tokens(json.dumps(payload, ensure_ascii=False)) + 900 > max_input:
        raise RuntimeError("Transcript edge excerpt exceeds safe input estimate.")
    return payload, opening, ending

def extract_json(content: str) -> dict[str, Any]:
    if not isinstance(content, str) or not content.strip():
        raise ValueError("empty_model_content")
    cleaned = re.sub(r"<think>.*?</think>", "", content, flags=re.S).strip()
    cleaned = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", cleaned, flags=re.I)
    try:
        value = json.loads(cleaned)
    except json.JSONDecodeError:
        first, last = cleaned.find("{"), cleaned.rfind("}")
        if first < 0 or last <= first:
            raise ValueError("no_complete_json_object")
        value = json.loads(cleaned[first:last+1])
    if not isinstance(value, dict):
        raise ValueError("response_json_not_object")
    required = {"decision", "start", "end", "opening", "ending", "reason"}
    missing = sorted(required - value.keys())
    if missing:
        raise ValueError("missing_fields:" + ",".join(missing))
    if str(value["decision"]).lower() not in {"keep", "adjust", "review"}:
        raise ValueError("invalid_decision")
    if str(value["opening"]).lower() not in {"complete", "mid_sentence", "fragment", "uncertain"}:
        raise ValueError("invalid_opening_classification")
    if str(value["ending"]).lower() not in {"complete", "mid_sentence", "fragment", "uncertain"}:
        raise ValueError("invalid_ending_classification")
    if not str(value["reason"]).strip():
        raise ValueError("empty_reason")
    start, end = float(value["start"]), float(value["end"])
    if not (start >= 0 and end > start and start < float("inf") and end < float("inf")):
        raise ValueError("invalid_boundary_timestamps")
    return value

def build_request_body(payload: dict[str, Any], system_prompt: str = SYSTEM) -> dict[str, Any]:
    # This is a schema-driven task. NVIDIA recommends disabling thinking for JSON output.
    return {
        "model": MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False, separators=(",", ":"))}
        ],
        "temperature": 0.1,
        "max_tokens": REQUEST_COMPLETION_CAP,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_object"}
    }


def _send_nvidia(api_key: str, body: dict[str, Any], timeout: int):
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read().decode("utf-8", errors="replace")
            result = json.loads(raw)
            headers = dict(response.headers.items())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:1500]
        raise RuntimeError(f"NVIDIA API HTTP {exc.code}: {detail}") from exc
    choices = result.get("choices") or []
    if not choices:
        raise RuntimeError("NVIDIA response contained no choices.")
    choice = choices[0]
    message = choice.get("message") or {}
    content = message.get("content")
    finish_reason = choice.get("finish_reason")
    usage = result.get("usage") or {}
    reasoning = message.get("reasoning_content") or message.get("reasoning") or ""
    diagnostics = {
        "finish_reason": finish_reason,
        "model_returned": result.get("model"),
        "content_length": len(content) if isinstance(content, str) else 0,
        "reasoning_content_length": len(reasoning) if isinstance(reasoning, str) else 0,
        "usage": usage,
        "response_id": result.get("id"),
        "request_id": headers.get("request-id") or headers.get("x-request-id")
    }
    if finish_reason != "stop":
        raise InvalidModelResponse(f"non_terminal_finish_reason:{finish_reason}", diagnostics, content)
    try:
        answer = extract_json(content)
    except Exception as exc:
        raise InvalidModelResponse(str(exc), diagnostics, content) from exc
    return answer, diagnostics


def request_nvidia(api_key: str, payload: dict[str, Any], timeout: int = 180):
    try:
        return _send_nvidia(api_key, build_request_body(payload), timeout)
    except InvalidModelResponse as first_error:
        # One schema-repair retry only. Transport errors are not retried.
        repair_system = SYSTEM + (
            "\\n\\nOUTPUT CONTRACT: Return ONLY one JSON object with exactly six keys: "
            "decision, start, end, opening, ending, reason. Do not copy, summarize, or echo "
            "the input payload. Example shape: "
            '{"decision":"keep","start":12.3,"end":34.5,"opening":"complete",'
            '"ending":"complete","reason":"Both edges are complete."}'
        )
        try:
            answer, diagnostics = _send_nvidia(
                api_key, build_request_body(payload, repair_system), timeout
            )
            diagnostics["retry_attempts"] = 1
            diagnostics["first_attempt_error"] = str(first_error)
            diagnostics["first_attempt_diagnostics"] = first_error.diagnostics
            return answer, diagnostics
        except InvalidModelResponse as retry_error:
            retry_error.diagnostics["retry_attempts"] = 1
            retry_error.diagnostics["first_attempt_error"] = str(first_error)
            retry_error.diagnostics["first_attempt_diagnostics"] = first_error.diagnostics
            raise retry_error

class InvalidModelResponse(RuntimeError):
    def __init__(self, reason: str, diagnostics: dict[str, Any], raw_content: Any):
        self.diagnostics = diagnostics
        self.raw_content = raw_content
        super().__init__(reason)

def nearest_word_boundary(value: float, words: list[dict[str, Any]], side: str, tolerance: float = 0.30):
    vals = [w["start"] if side == "start" else w["end"] for w in words]
    if not vals:
        return None
    nearest = min(vals, key=lambda x: abs(x-value))
    return nearest if abs(nearest-value) <= tolerance else None

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--discovery", type=Path, required=True)
    parser.add_argument("--transcript", type=Path, required=True)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--max-input-estimate", type=int, default=SAFE_INPUT_ESTIMATE)
    args = parser.parse_args()
    api_key = os.environ.get("NVIDIA_API_KEY")
    if not api_key:
        raise SystemExit("Missing GitHub Actions secret NVIDIA_API_KEY.")
    discovery = json.loads(args.discovery.read_text())
    transcript = json.loads(args.transcript.read_text())
    baseline_data = json.loads(args.baseline.read_text())
    words = load_words(transcript)
    if not words:
        raise SystemExit("Transcript has no valid word timestamps.")
    baseline_by_key = {}
    for item in baseline_data.get("refined_candidates", []):
        c = item.get("candidate", {})
        try:
            baseline_by_key[(round(float(c["start"]), 2), round(float(c["end"]), 2))] = item
        except (KeyError, TypeError, ValueError):
            pass
    candidates = discovery.get("candidates", [])
    output = {
        "schema_version": "2.0-nvidia-boundary-experiment",
        "provider": "NVIDIA NIM", "model": MODEL, "api_url": API_URL,
        "per_request_completion_cap": REQUEST_COMPLETION_CAP,
        "response_acceptance": "finish_reason must be stop; all required JSON fields and enums must validate",
        "processing": "sequential one-candidate requests; previous-refiner window assessed with separate edge excerpts",
        "video_id": discovery.get("video_id"), "candidate_count": len(candidates),
        "completed_count": 0, "invalid_response_count": 0, "candidates": [],
        "token_usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    for index, candidate in enumerate(candidates, 1):
        key_id = (round(float(candidate["start"]), 2), round(float(candidate["end"]), 2))
        baseline = baseline_by_key.get(key_id, {})
        payload, opening_words, ending_words = build_prompt(candidate, words, baseline, args.max_input_estimate)
        estimate = estimate_tokens(json.dumps(payload, ensure_ascii=False))
        print(f"[NVIDIA {MODEL}] Candidate {index}/{len(candidates)} input_estimate={estimate}; sending.", flush=True)
        try:
            answer, diagnostics = request_nvidia(api_key, payload)
            decision = str(answer["decision"]).lower()
            proposed_start, proposed_end = float(answer["start"]), float(answer["end"])
            reasons = []
            # Apply model decisions to the previous refiner's window.
            original_start = float(baseline.get("start", candidate["start"]))
            original_end = float(baseline.get("end", candidate["end"]))
            opening_class = str(answer["opening"]).lower()
            ending_class = str(answer["ending"]).lower()
            if decision == "adjust":
                snapped_start = nearest_word_boundary(proposed_start, opening_words, "start")
                snapped_end = nearest_word_boundary(proposed_end, ending_words, "end")
                if snapped_start is None or snapped_end is None:
                    decision = "review"; reasons.append("model_boundary_not_near_correct_edge_word_timestamp")
                else:
                    proposed_start, proposed_end = snapped_start, snapped_end
                    if proposed_start < original_start-12.0 or proposed_end > original_end+12.0:
                        decision = "review"; reasons.append("proposed_extension_exceeds_12_second_safety_limit")
                    if proposed_end <= proposed_start or proposed_end-proposed_start > 90.0:
                        decision = "review"; reasons.append("proposed_duration_invalid_or_over_90_seconds")
                    if opening_class in {"mid_sentence", "fragment"} and proposed_start >= original_start-0.05:
                        decision = "review"; reasons.append("incomplete_opening_not_extended_earlier")
                    if ending_class in {"mid_sentence", "fragment"} and proposed_end <= original_end+0.05:
                        decision = "review"; reasons.append("incomplete_ending_not_extended_later")
                    if abs(proposed_start-original_start) <= 0.05 and abs(proposed_end-original_end) <= 0.05:
                        decision = "review"; reasons.append("adjust_decision_did_not_change_any_boundary")
            elif decision == "keep":
                if opening_class in {"mid_sentence", "fragment"} or ending_class in {"mid_sentence", "fragment"}:
                    decision = "review"
                    reasons.append("keep_decision_conflicts_with_incomplete_edge_classification")
            if decision != "adjust":
                proposed_start, proposed_end = original_start, original_end
            usage = diagnostics.get("usage") or {}
            for field in ("prompt_tokens", "completion_tokens", "total_tokens"):
                output["token_usage"][field] += int(usage.get(field, 0) or 0)
            item = {
                "rank": index, "candidate": candidate,
                "baseline": {"status": baseline.get("validation", {}).get("status"),
                             "reasons": baseline.get("validation", {}).get("reasons", []),
                             "start": baseline.get("start"), "end": baseline.get("end")},
                "model_result": {
                    "decision": decision, "start": round(proposed_start, 3), "end": round(proposed_end, 3),
                    "opening": opening_class, "ending": ending_class,
                    "reason": str(answer["reason"])[:700], "validation_reasons": reasons,
                    "api_diagnostics": diagnostics
                },
                "response_status": "valid"
            }
            output["completed_count"] += 1
            print(f"[NVIDIA] Candidate {index}: VALID decision={decision}; finish={diagnostics['finish_reason']}; completion_tokens={(diagnostics.get('usage') or {}).get('completion_tokens')}", flush=True)
        except InvalidModelResponse as exc:
            output["invalid_response_count"] += 1
            item = {
                "rank": index, "candidate": candidate,
                "model_result": {"decision": "review",
                                 "start": float(baseline.get("start", candidate["start"])),
                                 "end": float(baseline.get("end", candidate["end"])),
                                 "opening": "uncertain", "ending": "uncertain",
                                 "reason": "Response rejected: " + str(exc)},
                "response_status": "invalid", "api_diagnostics": exc.diagnostics,
                "raw_response_preview": str(exc.raw_content)[:1200]
            }
            print(f"[NVIDIA] Candidate {index}: INVALID response ({exc}); not counted as completed.", flush=True)
        except Exception as exc:
            output["invalid_response_count"] += 1
            item = {"rank": index, "candidate": candidate, "response_status": "request_error",
                    "error": str(exc)[:1500]}
            print(f"[NVIDIA] Candidate {index}: REQUEST ERROR ({exc}).", flush=True)
        output["candidates"].append(item)
        args.output.write_text(json.dumps(output, indent=2, ensure_ascii=False))
    summary = {k: output[k] for k in ("completed_count", "invalid_response_count", "candidate_count", "token_usage")}
    print(json.dumps(summary, indent=2), flush=True)
    if output["completed_count"] != output["candidate_count"] or output["invalid_response_count"]:
        raise SystemExit("Experiment incomplete: one or more candidates lacked a valid, complete model decision. See uploaded diagnostics artifact.")
if __name__ == "__main__":
    main()
