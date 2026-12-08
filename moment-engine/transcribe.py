#!/usr/bin/env python3
"""Fast local CPU transcription with word-level timestamps for Moment Engine.

Default is faster-whisper's multilingual tiny model with CTranslate2 int8 CPU
inference. It prioritizes throughput and low memory/download cost over accuracy.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

MODEL_SIZE = "tiny"
COMPUTE_TYPE = "int8"


def transcribe_audio(
    audio_path: str | Path,
    output_path: str | Path,
    model_size: str = MODEL_SIZE,
    device: str = "cpu",
    compute_type: str = COMPUTE_TYPE,
    language: str | None = None,
    cpu_threads: int = 4,
) -> dict[str, Any]:
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise RuntimeError("Install moment-engine/requirements-transcription.txt first") from exc

    started = time.monotonic()
    model = WhisperModel(
        model_size,
        device=device,
        compute_type=compute_type,
        cpu_threads=max(1, cpu_threads),
        num_workers=1,
    )
    segments_iter, info = model.transcribe(
        str(audio_path),
        language=language,
        beam_size=1,
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        word_timestamps=True,
        vad_filter=False,
    )

    segments: list[dict[str, Any]] = []
    all_words: list[dict[str, Any]] = []
    for segment in segments_iter:
        text = (segment.text or "").strip()
        words = []
        for word in (segment.words or []):
            token = (word.word or "").strip()
            if not token:
                continue
            item = {
                "start": round(float(word.start), 3),
                "end": round(float(word.end), 3),
                "text": token,
                "probability": round(float(word.probability), 4) if word.probability is not None else None,
            }
            words.append(item)
            all_words.append(item)
        if text and float(segment.end) > float(segment.start):
            segments.append({
                "start": round(float(segment.start), 3),
                "end": round(float(segment.end), 3),
                "text": text,
                "words": words,
            })

    result = {
        "schema_version": "1.0",
        "model": f"faster-whisper/{model_size}",
        "device": device,
        "compute_type": compute_type,
        "language": getattr(info, "language", language),
        "language_probability": round(float(info.language_probability), 4) if getattr(info, "language_probability", None) is not None else None,
        "duration_seconds": round(float(info.duration), 3) if getattr(info, "duration", None) is not None else None,
        "segment_count": len(segments),
        "word_count": len(all_words),
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "segments": segments,
        "words": all_words,
        "notes": [
            "tiny is the fastest standard Whisper model size; expect lower accuracy than base, small, or large-v3-turbo.",
            "Word timestamps are approximate alignment estimates, not guaranteed perfect sentence boundaries.",
            "No cloud transcription API is used."
        ],
    }
    Path(output_path).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("transcript.json"))
    parser.add_argument("--model", default=MODEL_SIZE, choices=["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"])
    parser.add_argument("--language", default=None, help="Optional ISO language code; auto-detect when omitted")
    parser.add_argument("--cpu-threads", type=int, default=4)
    args = parser.parse_args()
    if not args.audio.is_file():
        parser.error(f"Audio file does not exist: {args.audio}")
    result = transcribe_audio(args.audio, args.output, model_size=args.model, language=args.language, cpu_threads=args.cpu_threads)
    print(json.dumps({k: result[k] for k in ("model", "device", "compute_type", "language", "duration_seconds", "segment_count", "word_count", "elapsed_seconds")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
