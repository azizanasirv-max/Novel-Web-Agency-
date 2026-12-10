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

from extract_heatmap import analyze_video, extract_video_id
from semantic_detector import LocalSemanticModel, make_windows, score_windows, select_diverse
from transcribe import transcribe_audio


def resolve_source_video(video_url: str, source_video: Path | None, output_dir: Path) -> Path:
    """Use a pre-downloaded MP4 when supplied; otherwise use the SaveAPI MP4 downloader."""
    if source_video is not None:
        if not source_video.is_file() or source_video.stat().st_size <= 0:
            raise RuntimeError(f"Provided source video is missing or empty: {source_video}")
        print(f"[Source] Reusing downloaded MP4: {source_video} ({source_video.stat().st_size:,} bytes).", flush=True)
        return source_video

    output_dir.mkdir(parents=True, exist_ok=True)
    destination = output_dir / "source-video.mp4"
    script = Path(__file__).with_name("download_source.py")
    command = [
        sys.executable, str(script), "--url", video_url,
        "--output", str(destination),
    ]
    subprocess.run(command, check=True, timeout=1200)
    if not destination.is_file() or destination.stat().st_size <= 0:
        raise RuntimeError("SaveAPI downloader completed without a valid MP4.")
    return destination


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


def run_pipeline(video_url: str, output_path: Path, cache_dir: Path, top_k: int = 12, source_video: Path | None = None, transcript_output: Path | None = None, whisper_model: str = "large-v3-turbo", transcript_input: Path | None = None) -> dict[str, Any]:
    started = time.monotonic()
    try:
        heatmap = analyze_video(video_url)
    except Exception as exc:
        # Replay is optional evidence; a YouTube page fetch failure must not block transcription.
        heatmap = {"video_id": extract_video_id(video_url), "status": "unavailable",
                   "method": "fetch_error", "marker_count": 0, "markers": [],
                   "replay_peaks": [], "error": f"{type(exc).__name__}: {exc}"}
    source_path = resolve_source_video(video_url, source_video, output_path.parent / "downloads")
    if transcript_input is not None:
        transcript = json.loads(transcript_input.read_text(encoding="utf-8"))
        if not transcript.get("segments") or not transcript.get("words"):
            raise RuntimeError("Cached Whisper transcript is missing timestamped segments or words.")
    else:
        with tempfile.TemporaryDirectory(prefix="moment-engine-audio-") as temp:
            audio_path = Path(temp) / "source-audio.wav"
            subprocess.run([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(source_path), "-vn", "-ac", "1", "-ar", "16000",
                "-c:a", "pcm_s16le", str(audio_path),
            ], check=True, timeout=900)
            if not audio_path.is_file() or audio_path.stat().st_size <= 44:
                raise RuntimeError("FFmpeg produced no usable 16 kHz mono audio for Whisper.")
            transcript_path = Path(temp) / "transcript.json"
            transcript = transcribe_audio(audio_path, transcript_path, model_size=whisper_model, device="cpu", compute_type="int8", cpu_threads=4, beam_size=5, vad_filter=True)
    segments = transcript["segments"]
    if transcript_output is not None:
        transcript_output.parent.mkdir(parents=True, exist_ok=True)
        transcript_output.write_text(json.dumps(transcript, ensure_ascii=False, indent=2), encoding="utf-8")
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
        "source_video_bytes": source_path.stat().st_size,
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
            "Whisper model selection is configurable; large-v3-turbo is the default for stronger recognition, with confidence diagnostics retained for boundary review.",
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
    parser.add_argument("--source-video", type=Path, help="Use an already-downloaded source MP4 instead of SaveAPI")
    parser.add_argument("--transcript-output", type=Path, help="Optional path to export timestamped Whisper transcript JSON")
    parser.add_argument("--transcript-input", type=Path, help="Reuse an existing timestamped Whisper transcript")
    parser.add_argument("--whisper-model", default="large-v3-turbo", choices=["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"], help="Whisper model used for transcription")
    args = parser.parse_args()
    result = run_pipeline(args.video_url, args.output, args.cache_dir, args.top_k, args.source_video, args.transcript_output, args.whisper_model, args.transcript_input)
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
