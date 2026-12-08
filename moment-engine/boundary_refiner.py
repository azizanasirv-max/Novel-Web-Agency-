#!/usr/bin/env python3
"""Refine broad moment windows to coherent, confidence-aware transcript boundaries."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

TERMINAL = re.compile(r'[.!?]["\'”’)]*$')
INCOMPLETE_OPENERS = re.compile(
    r"^(but|and|because|so|which|that|although|however|therefore|then|or|yet|"
    r"though|while|when|if|unless|since|as)\\b", re.I
)


def _valid_words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    words = []
    for item in transcript.get("words", []):
        try:
            start, end = float(item["start"]), float(item["end"])
            token = str(item.get("text", "")).strip()
            probability = item.get("probability")
            probability = float(probability) if probability is not None else None
        except (KeyError, TypeError, ValueError):
            continue
        if start >= 0 and end > start and token:
            words.append({"start": start, "end": end, "text": token, "probability": probability})
    if not words:
        for segment in transcript.get("segments", []):
            try:
                start, end = float(segment["start"]), float(segment["end"])
                token = str(segment.get("text", "")).strip()
            except (KeyError, TypeError, ValueError):
                continue
            if start >= 0 and end > start and token:
                words.append({"start": start, "end": end, "text": token, "probability": None})
    # Remove duplicate/overlapping timestamp entries while retaining chronological order.
    words.sort(key=lambda w: (w["start"], w["end"]))
    deduped = []
    seen = set()
    for word in words:
        key = (round(word["start"], 3), round(word["end"], 3), word["text"])
        if key not in seen:
            deduped.append(word)
            seen.add(key)
    return deduped


def _sentences(words: list[dict[str, Any]], pause_seconds: float) -> list[dict[str, Any]]:
    groups, current = [], []
    for word in words:
        if current and word["start"] - current[-1]["end"] >= pause_seconds:
            groups.append(current)
            current = []
        current.append(word)
        if TERMINAL.search(word["text"]):
            groups.append(current)
            current = []
    if current:
        groups.append(current)

    sentences = []
    for group in groups:
        probs = [w["probability"] for w in group if w.get("probability") is not None]
        sentences.append({
            "start": group[0]["start"],
            "end": group[-1]["end"],
            "text": " ".join(w["text"] for w in group).strip(),
            "word_count": len(group),
            "terminal_punctuation": bool(TERMINAL.search(group[-1]["text"])),
            "mean_word_probability": sum(probs) / len(probs) if probs else None,
        })
    return sentences


def _opening_needs_context(text: str, previous: dict[str, Any] | None) -> bool:
    stripped = text.lstrip('"\'“‘([{ ')
    if INCOMPLETE_OPENERS.search(stripped):
        return True
    first_token = stripped.split(maxsplit=1)[0] if stripped else ""
    # A lowercase opening often means the transcript was split at a pause,
    # rather than at a true sentence boundary.
    return bool(first_token and first_token[:1].islower() and (previous is None or not previous["terminal_punctuation"]))


def refine_candidate(
    candidate: dict[str, Any],
    sentences: list[dict[str, Any]],
    duration: float,
    max_duration: float = 90.0,
    min_duration: float = 8.0,
    context_lookback: float = 8.0,
    confidence_threshold: float = 0.45,
) -> dict[str, Any]:
    original_start, original_end = float(candidate["start"]), float(candidate["end"])
    if original_start < 0 or original_end <= original_start:
        raise ValueError("Candidate timestamps must satisfy 0 <= start < end")
    if original_end > duration + 0.5:
        raise ValueError("Candidate extends beyond source duration")
    if not sentences:
        raise ValueError("No usable timestamped transcript words or segments")

    first = next((i for i, s in enumerate(sentences)
                  if s["start"] <= original_start <= s["end"]), None)
    if first is None:
        following = next((i for i, s in enumerate(sentences) if s["start"] > original_start), None)
        if following is not None and sentences[following]["start"] - original_start <= 2.0:
            first = following
        else:
            prior = [i for i, s in enumerate(sentences) if s["end"] <= original_start]
            first = prior[-1] if prior else 0

    # Include context for conjunction-led fragments and pause-split continuations.
    if first > 0:
        previous = sentences[first - 1]
        if (sentences[first]["start"] - previous["end"] <= context_lookback
                and _opening_needs_context(sentences[first]["text"], previous)):
            first -= 1

    last = next((i for i, s in enumerate(sentences)
                 if s["start"] <= original_end <= s["end"]), None)
    if last is None:
        prior = [i for i, s in enumerate(sentences) if s["end"] <= original_end]
        last = prior[-1] if prior else first
        following = next((i for i, s in enumerate(sentences) if s["start"] > original_end), None)
        # A pause is not proof of sentence completion. Include the next group
        # when the current group has no terminal punctuation and the gap is local.
        if (following is not None and not sentences[last]["terminal_punctuation"]
                and sentences[following]["start"] - sentences[last]["end"] <= context_lookback):
            last = following

    if last < first:
        last = first
    refined_start = max(0.0, sentences[first]["start"])
    refined_end = min(duration, sentences[last]["end"])
    refined_duration = refined_end - refined_start
    included = sentences[first:last + 1]
    text = " ".join(s["text"] for s in included).strip()
    probs = [s["mean_word_probability"] for s in included if s["mean_word_probability"] is not None]
    mean_confidence = sum(probs) / len(probs) if probs else None

    reasons = []
    if refined_duration < min_duration:
        reasons.append("below_minimum_duration")
    if refined_duration > max_duration:
        reasons.append("above_maximum_duration")
    if not included[-1]["terminal_punctuation"]:
        reasons.append("ending_without_terminal_punctuation")
    if _opening_needs_context(included[0]["text"], None):
        reasons.append("opening_may_be_fragment")
    if not text:
        reasons.append("empty_transcript")
    if mean_confidence is not None and mean_confidence < confidence_threshold:
        reasons.append("low_transcript_confidence")

    return {
        "candidate": candidate,
        "original_start": round(original_start, 3),
        "original_end": round(original_end, 3),
        "start": round(refined_start, 3),
        "end": round(refined_end, 3),
        "duration": round(refined_duration, 3),
        "start_adjustment": round(refined_start - original_start, 3),
        "end_adjustment": round(refined_end - original_end, 3),
        "text": text,
        "sentence_count": len(included),
        "mean_word_probability": round(mean_confidence, 4) if mean_confidence is not None else None,
        "validation": {"status": "pass" if not reasons else "review", "reasons": reasons},
    }


def refine_moments(discovery: dict[str, Any], transcript: dict[str, Any],
                   max_duration: float = 90.0, min_duration: float = 8.0) -> dict[str, Any]:
    duration = float(discovery.get("duration_seconds") or transcript.get("duration_seconds") or 0)
    if duration <= 0:
        raise ValueError("A positive source duration is required")
    words = _valid_words(transcript)
    sentences = _sentences(words, pause_seconds=1.0)
    if not sentences:
        raise ValueError("Transcript contains no valid timed speech")

    refined = [
        refine_candidate(c, sentences, duration, max_duration, min_duration)
        for c in discovery.get("candidates", [])
    ]
    refined.sort(key=lambda item: float(item["candidate"].get(
        "combined_score", item["candidate"].get("score", 0))), reverse=True)

    # Confidence is a transcript-level signal: if Whisper itself reports a
    # weak language detection or low average token confidence, don't mark clips
    # as trustworthy merely because punctuation happened to be present.
    global_confidence = transcript.get("mean_word_probability")
    if global_confidence is None:
        known = [w["probability"] for w in words if w.get("probability") is not None]
        global_confidence = sum(known) / len(known) if known else None
    language_confidence = transcript.get("language_probability")
    global_reasons = []
    if global_confidence is not None and float(global_confidence) < 0.55:
        global_reasons.append("transcript_global_confidence_low")
    if language_confidence is not None and float(language_confidence) < 0.70:
        global_reasons.append("transcript_language_detection_uncertain")

    for index, item in enumerate(refined):
        overlap = any(
            max(0.0, min(item["end"], other["end"]) - max(item["start"], other["start"]))
            / max(0.001, min(item["duration"], other["duration"])) > 0.5
            for other in refined[:index]
        )
        item["validation"]["overlaps_higher_ranked_clip"] = overlap
        if overlap:
            item["validation"]["reasons"].append("overlaps_higher_ranked_clip")
        for reason in global_reasons:
            item["validation"]["reasons"].append(reason)
        if item["validation"]["reasons"]:
            item["validation"]["status"] = "review"

    passed = sum(x["validation"]["status"] == "pass" for x in refined)
    return {
        "schema_version": "1.1",
        "component": "clip-boundary-refinement",
        "video_id": discovery.get("video_id"),
        "duration_seconds": duration,
        "transcript_word_count": len(words),
        "sentence_count": len(sentences),
        "transcript_quality": {
            "model": transcript.get("model"),
            "language": transcript.get("language"),
            "language_probability": language_confidence,
            "mean_word_probability": round(float(global_confidence), 4) if global_confidence is not None else None,
            "global_review_reasons": global_reasons,
        },
        "candidate_count": len(refined),
        "passed_count": passed,
        "review_count": len(refined) - passed,
        "refined_candidates": refined,
        "notes": [
            "Boundaries use timestamped words, punctuation, pauses and Whisper confidence diagnostics; they are estimates, not acoustic ground truth.",
            "Unfinished openings/endings, weak recognition confidence, long clips and overlap are flagged for review.",
            "Candidates are never silently truncated to satisfy duration limits; original discovery evidence is preserved.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--discovery", type=Path, required=True)
    parser.add_argument("--transcript", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("refined-moments.json"))
    parser.add_argument("--max-duration", type=float, default=90.0)
    parser.add_argument("--min-duration", type=float, default=8.0)
    args = parser.parse_args()
    discovery = json.loads(args.discovery.read_text(encoding="utf-8"))
    transcript = json.loads(args.transcript.read_text(encoding="utf-8"))
    result = refine_moments(discovery, transcript, args.max_duration, args.min_duration)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "candidate_count": result["candidate_count"],
        "passed": result["passed_count"],
        "review": result["review_count"],
        "sentence_count": result["sentence_count"],
        "transcript_quality": result["transcript_quality"],
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
