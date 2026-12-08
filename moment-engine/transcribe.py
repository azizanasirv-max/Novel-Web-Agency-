#!/usr/bin/env python3
"""Accurate local CPU transcription with word-level timestamps for Moment Engine."""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

# Large-v3-turbo is a substantially stronger speech recognizer than tiny while
# retaining much better CPU throughput than full large-v3.
MODEL_SIZE = "large-v3-turbo"
COMPUTE_TYPE = "int8"


def transcribe_audio(
    audio_path: str | Path,
    output_path: str | Path,
    model_size: str = MODEL_SIZE,
    device: str = "cpu",
    compute_type: str = COMPUTE_TYPE,
    language: str | None = None,
    cpu_threads: int = 4,
    beam_size: int = 5,
    vad_filter: bool = True,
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
        beam_size=max(1, beam_size),
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        word_timestamps=True,
        vad_filter=vad_filter,
        vad_parameters={"min_silence_duration_ms": 500, "speech_pad_ms": 200} if vad_filter else None,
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
                "avg_logprob": round(float(segment.avg_logprob), 4) if getattr(segment, "avg_logprob", None) is not None else None,
                "no_speech_prob": round(float(segment.no_speech_prob), 4) if getattr(segment, "no_speech_prob", None) is not None else None,
            })

    probabilities = [w["probability"] for w in all_words if w["probability"] is not None]
    result = {
        "schema_version": "1.1",
        "model": f"faster-whisper/{model_size}",
        "device": device,
        "compute_type": compute_type,
        "beam_size": max(1, beam_size),
        "vad_filter": vad_filter,
        "language": getattr(info, "language", language),
        "language_probability": round(float(info.language_probability), 4) if getattr(info, "language_probability", None) is not None else None,
        "mean_word_probability": round(sum(probabilities) / len(probabilities), 4) if probabilities else None,
        "duration_seconds": round(float(info.duration), 3) if getattr(info, "duration", None) is not None else None,
        "segment_count": len(segments),
        "word_count": len(all_words),
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "segments": segments,
        "words": all_words,
        "notes": [
            "large-v3-turbo with int8 CPU inference and beam search is used for improved recognition accuracy.",
            "VAD filters long non-speech intervals; word timestamps remain estimates, not acoustic ground truth.",
            "Word and segment confidence diagnostics are retained for downstream boundary review.",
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
    parser.add_argument("--beam-size", type=int, default=5)
    parser.add_argument("--no-vad", action="store_true", help="Disable voice activity detection")
    args = parser.parse_args()
    if not args.audio.is_file():
        parser.error(f"Audio file does not exist: {args.audio}")
    result = transcribe_audio(
        args.audio, args.output, model_size=args.model, language=args.language,
        cpu_threads=args.cpu_threads, beam_size=args.beam_size, vad_filter=not args.no_vad,
    )
    print(json.dumps({k: result[k] for k in ("model", "device", "compute_type", "beam_size", "vad_filter", "language", "language_probability", "mean_word_probability", "duration_seconds", "segment_count", "word_count", "elapsed_seconds")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
