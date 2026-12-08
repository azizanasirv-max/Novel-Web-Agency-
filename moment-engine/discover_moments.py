#!/usr/bin/env python3
"""End-to-end first-stage discovery: YouTube heatmap + local Whisper + semantic ranking."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from extract_heatmap import analyze_video
from semantic_detector import LocalSemanticModel, make_windows, score_windows, select_diverse
from transcribe import transcribe_audio


def download_audio(video_url: str, output_dir: Path) -> Path:
    """Download best available audio only; yt-dlp writes the actual container extension."""
    output_dir.mkdir(parents=True, exist_ok=True)
    template = str(output_dir / "source.%(ext)s")
    command = [
        sys.executable, "-m", "yt_dlp",
        "--no-playlist", "--no-warnings", "--no-progress",
        "--extractor-args", "youtube:player_client=web_safari",
        "-f", "bestaudio/best", "-o", template, video_url,
    ]
    subprocess.run(command, check=True, timeout=900)
    candidates = [p for p in output_dir.glob("source.*") if p.is_file() and p.stat().st_size > 0]
    if not candidates:
        raise RuntimeError("yt-dlp completed but no audio file was produced")
    return max(candidates, key=lambda p: p.stat().st_size)


def add_replay_evidence(candidates: list[dict[str, Any]], heatmap: dict[str, Any]) -> list[dict[str, Any]]:
    """Attach a modest replay boost; semantic score remains primary and replay is optional."""
    markers = heatmap.get("markers") or []
    peaks = heatmap.get("replay_peaks") or []
    for candidate in candidates:
        start, end = float(candidate["start"]), float(candidate["end"])
        relevant = [
            float(m.get("intensity", 0.0)) for m in markers
            if float(m.get("start_seconds", m.get("start_ms", 0) / 1000.0)) <= end
            and float(m.get("end_seconds", (m.get("start_ms", 0) + m.get("duration_ms", 0)) / 1000.0)) >= start
        ]
        peak_hits = [
            p for p in peaks
            if float(p.get("peak_seconds", -1)) >= start and float(p.get("peak_seconds", -1)) <= end
        ]
        replay_score = max(relevant, default=0.0)
        candidate["replay_evidence"] = {
            "available": bool(markers),
            "score": round(replay_score, 4),
            "peak_count": len(peak_hits),
            "peak_timestamps": [round(float(p["peak_seconds"]), 3) for p in peak_hits],
        }
        # Only a small 8% maximum additive contribution: replay cannot rescue weak content.
        candidate["combined_score"] = round(
            min(1.0, float(candidate["score"]) + 0.08 * replay_score), 4
        )
    return sorted(candidates, key=lambda x: x["combined_score"], reverse=True)


def run_pipeline(video_url: str, output_path: Path, cache_dir: Path, top_k: int = 12) -> dict[str, Any]:
    started = time.monotonic()
    heatmap = analyze_video(video_url)
    with tempfile.TemporaryDirectory(prefix="moment-engine-audio-") as temp:
        audio_path = download_audio(video_url, Path(temp))
        transcript_path = Path(temp) / "transcript.json"
        transcript = transcribe_audio(audio_path, transcript_path, model_size="tiny", device="cpu", compute_type="int8")
        segments = transcript["segments"]
        if not segments:
            raise RuntimeError("Whisper returned no speech segments; semantic ranking cannot proceed")
        windows = make_windows(segments)
        model = LocalSemanticModel(cache_dir)
        ranked = score_windows(windows, model)
        candidates = add_replay_evidence(select_diverse(ranked, top_k), heatmap)

    duration = transcript.get("duration_seconds")
    if duration and heatmap.get("markers"):
        out_of_range = [
            m for m in heatmap["markers"]
            if float(m.get("end_seconds", 0)) > float(duration) + 2.0
        ]
        if out_of_range:
            raise RuntimeError(
                f"Heatmap has {len(out_of_range)} markers beyond Whisper's measured audio duration "
                f"({duration}s); refusing to combine mismatched timelines"
            )

    result = {
        "schema_version": "1.0",
        "video_id": heatmap["video_id"],
        "source_url": video_url,
        "duration_seconds": duration,
        "inputs": {
            "youtube_most_replayed": {
                "status": heatmap["status"],
                "method": heatmap["method"],
                "marker_count": heatmap["marker_count"],
                "peak_count": len(heatmap["replay_peaks"]),
            },
            "transcription": {
                "model": transcript["model"],
                "language": transcript["language"],
                "segment_count": transcript["segment_count"],
                "word_count": transcript["word_count"],
                "elapsed_seconds": transcript["elapsed_seconds"],
            },
            "semantic": {
                "model": "Xenova/all-MiniLM-L6-v2",
                "inference": "local_onnx_cpu",
                "window_count": len(windows),
            },
        },
        "candidates": candidates,
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "limitations": [
            "Replay contributes at most a small 8% additive boost; semantic quality remains primary.",
            "If replay data is unavailable, semantic candidates are still ranked.",
            "This stage ranks broad transcript windows; final clip openings/endings need a later boundary-refinement stage.",
            "Whisper tiny is optimized for speed and can misrecognize speech; inspect transcript quality before trusting semantic ranking.",
        ],
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video-url", required=True)
    parser.add_argument("--output", type=Path, default=Path("moment-discovery.json"))
    parser.add_argument("--cache-dir", type=Path, default=Path(".cache/models"))
    parser.add_argument("--top-k", type=int, default=12)
    args = parser.parse_args()
    result = run_pipeline(args.video_url, args.output, args.cache_dir, args.top_k)
    print(json.dumps({
        "video_id": result["video_id"],
        "duration_seconds": result["duration_seconds"],
        "inputs": result["inputs"],
        "candidate_count": len(result["candidates"]),
        "elapsed_seconds": result["elapsed_seconds"],
    }, indent=2))
    for i, candidate in enumerate(result["candidates"][:5], 1):
        print(f"#{i} {candidate['start']:.1f}-{candidate['end']:.1f}s "
              f"semantic={candidate['score']:.3f} combined={candidate['combined_score']:.3f} "
              f"replay={candidate['replay_evidence']['score']:.2f} {candidate['text'][:180]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
