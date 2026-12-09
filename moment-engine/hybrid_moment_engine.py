#!/usr/bin/env python3
"""Hybrid moment boundary repair and top-k selection using transcript timing + FFmpeg silence evidence."""
from __future__ import annotations
import argparse, json, re, subprocess
from pathlib import Path
from typing import Any
from non_ai_boundary_reasoner import make_units, refine_one, valid_words

SILENCE_START = re.compile(r"silence_start:\s*([-+]?\d+(?:\.\d+)?)")
SILENCE_END = re.compile(r"silence_end:\s*([-+]?\d+(?:\.\d+)?)")


def detect_silences(audio_path: str | Path, noise_db: float = -35.0, min_silence: float = 0.25) -> list[dict[str, float]]:
    """Use FFmpeg's inexpensive silencedetect filter; no second ASR/VAD model is loaded."""
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-i", str(audio_path),
           "-af", f"silencedetect=noise={noise_db}dB:d={min_silence}", "-f", "null", "-"]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=900, check=False)
    log = (proc.stderr or "") + "\n" + (proc.stdout or "")
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg silence detection failed (exit {proc.returncode}): {log[-1200:]}")
    events: list[tuple[str, float]] = []
    for line in log.splitlines():
        a, b = SILENCE_START.search(line), SILENCE_END.search(line)
        if a: events.append(("start", float(a.group(1))))
        if b: events.append(("end", float(b.group(1))))
    events.sort(key=lambda x: x[1])
    silences: list[dict[str, float]] = []
    opened: float | None = None
    for kind, ts in events:
        if kind == "start":
            opened = ts
        elif opened is not None and ts >= opened:
            silences.append({"start": round(opened, 3), "end": round(ts, 3), "duration": round(ts-opened, 3)})
            opened = None
    return silences


def edge_evidence(timestamp: float, side: str, silences: list[dict[str, float]], tolerance: float = 0.8) -> dict[str, Any]:
    """Silence near an edge corroborates a boundary; it never moves the word timestamp."""
    key = "end" if side == "start" else "start"
    distances = [abs(timestamp - float(s[key])) for s in silences]
    nearest = min(distances) if distances else None
    return {"aligned": nearest is not None and nearest <= tolerance,
            "nearest_silence_edge_seconds": round(nearest, 3) if nearest is not None else None,
            "tolerance_seconds": tolerance,
            "signal": "ffmpeg_silencedetect" if silences else "unavailable"}


def _base_score(candidate: dict[str, Any]) -> float:
    raw = candidate.get("combined_score", candidate.get("score", 0.0))
    try: return max(0.0, min(1.0, float(raw)))
    except (TypeError, ValueError): return 0.0


def _overlap_ratio(a: dict[str, Any], b: dict[str, Any]) -> float:
    overlap = max(0.0, min(a["end"], b["end"]) - max(a["start"], b["start"]))
    return overlap / max(0.001, min(a["end"]-a["start"], b["end"]-b["start"]))


def run(discovery: dict[str, Any], transcript: dict[str, Any], silences: list[dict[str, float]] | None = None,
        top_k: int = 5, max_duration: float = 90.0, max_extension_each_side: float = 12.0) -> dict[str, Any]:
    duration = float(discovery.get("duration_seconds") or transcript.get("duration_seconds") or 0)
    units = make_units(valid_words(transcript))
    if duration <= 0 or not units:
        raise ValueError("Missing positive source duration or valid timestamped transcript words")
    if top_k < 1:
        raise ValueError("top_k must be at least 1")
    silences = silences or []
    results = []
    for candidate in discovery.get("candidates", []):
        repaired = refine_one(candidate, units, duration, max_duration=max_duration,
                              max_extension_each_side=max_extension_each_side)
        start_edge = edge_evidence(repaired["start"], "start", silences)
        end_edge = edge_evidence(repaired["end"], "end", silences)
        reasons = repaired["validation"]["reasons"]
        score = _base_score(candidate)
        # Editorial candidate score remains primary; deterministic quality and acoustic
        # evidence only make bounded adjustments and cannot rescue an invalid window.
        score += 0.08 if repaired["validation"]["status"] == "pass" else -0.12
        score += 0.025 if start_edge["aligned"] else 0.0
        score += 0.025 if end_edge["aligned"] else 0.0
        if repaired["duration"] < 8.0 or repaired["duration"] > max_duration:
            score -= 0.25
        repaired["rank_score"] = round(max(0.0, min(1.0, score)), 4)
        repaired["opening_class"] = "repaired_mid_sentence" if any("start_was_mid_sentence" in x for x in reasons) else ("unresolved_fragment" if any("opening" in x or "dependent_clause" in x for x in reasons) else "boundary_aligned_or_not_flagged")
        repaired["ending_class"] = "repaired_mid_sentence" if any("end_was_mid_sentence" in x or "unfinished_phrase" in x for x in reasons) else ("unresolved_fragment" if any("ending" in x for x in reasons) else "boundary_aligned_or_not_flagged")
        repaired["audio_evidence"] = {"opening": start_edge, "ending": end_edge}
        results.append(repaired)

    results.sort(key=lambda x: (x["rank_score"], _base_score(x["candidate"])), reverse=True)
    selected = []
    for item in results:
        if item["validation"]["status"] != "pass":
            continue
        if any(_overlap_ratio(item, chosen) > 0.5 for chosen in selected):
            continue
        selected.append(item)
        if len(selected) >= top_k:
            break
    return {
        "schema_version": "1.0",
        "component": "hybrid-moment-boundary-quality-engine",
        "video_id": discovery.get("video_id"),
        "duration_seconds": duration,
        "method": "Whisper word timestamps + deterministic sentence repair + FFmpeg silence corroboration + existing semantic/replay score",
        "audio_signal": {"method": "ffmpeg_silencedetect", "silence_interval_count": len(silences), "used_for_timestamp_changes": False},
        "candidate_count": len(results),
        "selected_count": len(selected),
        "selected_clips": [{k: item[k] for k in ("start", "end", "duration", "text", "rank_score", "opening_class", "ending_class", "audio_evidence", "validation", "candidate")} for item in selected],
        "ranked_candidates": results,
        "notes": ["Silence is corroborating evidence only; final boundaries remain snapped to transcript word/sentence timestamps.",
                  "Only candidates passing deterministic boundary validation are selected.",
                  "Fewer than top_k clips are returned if fewer candidates pass; no timestamps are fabricated.",
                  "Semantic/replay scores are inherited from discovery and are not a new AI judgment of virality."],
    }


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--discovery", type=Path, required=True)
    p.add_argument("--transcript", type=Path, required=True)
    p.add_argument("--audio", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--top-k", type=int, default=5)
    p.add_argument("--noise-db", type=float, default=-35.0)
    p.add_argument("--min-silence", type=float, default=0.25)
    args = p.parse_args()
    if not args.audio.is_file(): p.error(f"Audio/video file does not exist: {args.audio}")
    silences = detect_silences(args.audio, args.noise_db, args.min_silence)
    result = run(json.loads(args.discovery.read_text(encoding="utf-8")),
                 json.loads(args.transcript.read_text(encoding="utf-8")), silences, args.top_k)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: result[k] for k in ("video_id", "candidate_count", "selected_count", "audio_signal")}, indent=2))
    for i, item in enumerate(result["selected_clips"], 1):
        print(f"#{i} {item['start']:.2f}-{item['end']:.2f}s score={item['rank_score']:.3f} {item['validation']['status']}")
    return 0

if __name__ == "__main__": raise SystemExit(main())
