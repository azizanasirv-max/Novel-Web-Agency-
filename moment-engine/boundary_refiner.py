#!/usr/bin/env python3
"""Refine broad moment windows to complete transcript sentence boundaries."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

TERMINAL = re.compile(r'[.!?]["\'”’)]*$')
INCOMPLETE_OPENERS = re.compile(r"^(but|and|because|so|which|that|although|however|therefore|then|or|yet)\\b", re.I)


def _valid_words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    words = []
    for item in transcript.get("words", []):
        try:
            start, end = float(item["start"]), float(item["end"])
            text = str(item.get("text", "")).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if start >= 0 and end > start and text:
            words.append({"start": start, "end": end, "text": text})
    if not words:
        for segment in transcript.get("segments", []):
            try:
                start, end = float(segment["start"]), float(segment["end"])
                text = str(segment.get("text", "")).strip()
            except (KeyError, TypeError, ValueError):
                continue
            if start >= 0 and end > start and text:
                words.append({"start": start, "end": end, "text": text})
    return sorted(words, key=lambda w: (w["start"], w["end"]))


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
    return [{
        "start": group[0]["start"],
        "end": group[-1]["end"],
        "text": " ".join(w["text"] for w in group).strip(),
        "word_count": len(group),
        "terminal_punctuation": bool(TERMINAL.search(group[-1]["text"])),
    } for group in groups if group]


def refine_candidate(
    candidate: dict[str, Any],
    sentences: list[dict[str, Any]],
    duration: float,
    max_duration: float = 90.0,
    min_duration: float = 8.0,
    context_lookback: float = 8.0,
) -> dict[str, Any]:
    original_start, original_end = float(candidate["start"]), float(candidate["end"])
    if original_start < 0 or original_end <= original_start:
        raise ValueError("Candidate timestamps must satisfy 0 <= start < end")
    if original_end > duration + 0.5:
        raise ValueError("Candidate extends beyond source duration")
    if not sentences:
        raise ValueError("No usable timestamped transcript words or segments")

    # Start at the sentence containing the coarse start; if it falls in a gap,
    # choose the next sentence only when it is close, otherwise retain nearest prior.
    first = next((i for i, s in enumerate(sentences)
                  if s["start"] <= original_start <= s["end"]), None)
    if first is None:
        following = next((i for i, s in enumerate(sentences) if s["start"] > original_start), None)
        if following is not None and sentences[following]["start"] - original_start <= 2.0:
            first = following
        else:
            prior = [i for i, s in enumerate(sentences) if s["end"] <= original_start]
            first = prior[-1] if prior else 0

    # If the opening begins with a dependent/conjunctive phrase, include one
    # nearby preceding sentence so the clip does not begin without context.
    opening = sentences[first]["text"]
    if first > 0 and INCOMPLETE_OPENERS.search(opening):
        previous = sentences[first - 1]
        if sentences[first]["start"] - previous["end"] <= context_lookback:
            first -= 1

    last = next((i for i, s in enumerate(sentences)
                 if s["start"] <= original_end <= s["end"]), None)
    if last is None:
        prior = [i for i, s in enumerate(sentences) if s["end"] <= original_end]
        last = prior[-1] if prior else first
        following = next((i for i, s in enumerate(sentences) if s["start"] > original_end), None)
        # If the candidate ends in a pause before the next sentence, include it
        # only when the current sentence lacks terminal punctuation.
        if following is not None and not sentences[last]["terminal_punctuation"]:
            last = following

    if last < first:
        last = first
    refined_start = max(0.0, sentences[first]["start"])
    refined_end = min(duration, sentences[last]["end"])
    refined_duration = refined_end - refined_start
    included = sentences[first:last + 1]
    text = " ".join(s["text"] for s in included).strip()

    reasons = []
    if refined_duration < min_duration:
        reasons.append("below_minimum_duration")
    if refined_duration > max_duration:
        reasons.append("above_maximum_duration")
    if not included[-1]["terminal_punctuation"]:
        reasons.append("ending_without_terminal_punctuation")
    if not text:
        reasons.append("empty_transcript")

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
    refined.sort(key=lambda item: float(item["candidate"].get("combined_score",
                         item["candidate"].get("score", 0))), reverse=True)
    for index, item in enumerate(refined):
        overlap = any(
            max(0.0, min(item["end"], other["end"]) - max(item["start"], other["start"]))
            / max(0.001, min(item["duration"], other["duration"])) > 0.5
            for other in refined[:index]
        )
        item["validation"]["overlaps_higher_ranked_clip"] = overlap
        if overlap:
            item["validation"]["reasons"].append("overlaps_higher_ranked_clip")
            item["validation"]["status"] = "review"
    return {
        "schema_version": "1.0",
        "component": "clip-boundary-refinement",
        "video_id": discovery.get("video_id"),
        "duration_seconds": duration,
        "transcript_word_count": len(words),
        "sentence_count": len(sentences),
        "candidate_count": len(refined),
        "refined_candidates": refined,
        "notes": [
            "Boundaries are inferred from Whisper timestamps, punctuation and pauses; they are estimates, not acoustic ground truth.",
            "Candidates marked review require inspection; they are not silently truncated to satisfy duration limits.",
            "Original discovery scores and replay evidence are preserved inside each candidate.",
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
    passed = sum(x["validation"]["status"] == "pass" for x in result["refined_candidates"])
    print(json.dumps({"candidate_count": result["candidate_count"], "passed": passed,
                      "review": result["candidate_count"] - passed,
                      "sentence_count": result["sentence_count"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
