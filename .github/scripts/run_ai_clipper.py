#!/usr/bin/env python3
"""Transcript-driven Shorts selection with Whisper and the upstream OpenCV cropper.

No Gemini, Groq, GPT-OSS, or other remote vision/LLM API is called.
Whisper supplies timestamped speech; local scoring finds hook-rich, coherent
45-90 second passages; the upstream OpenCV cropper handles vertical framing.
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

HOOK_PATTERNS = [
    (r"\b(secret|truth|mistake|wrong|nobody|never|always|shocking|surprising)\b", 5),
    (r"\b(how to|here is how|the reason|the problem|the solution|what if)\b", 4),
    (r"\b(because|therefore|which means|as a result|the key)\b", 2),
    (r"\b(first|second|third|step|tip|rule|lesson)\b", 2),
    (r"\b(amazing|incredible|terrible|dangerous|important|powerful)\b", 2),
]
FILLER = {"um", "uh", "you know", "like", "sort of", "kind of", "okay", "so", "yeah"}

def fail(message):
    raise SystemExit(message)

def segment_score(text):
    clean = text.strip()
    lower = clean.lower()
    words = re.findall(r"[A-Za-z0-9']+", lower)
    if not words:
        return 0.0
    score = min(len(words) / 18.0, 2.5)
    for pattern, weight in HOOK_PATTERNS:
        if re.search(pattern, lower):
            score += weight
    if "?" in clean:
        score += 1.5
    if "!" in clean:
        score += 1.0
    if re.search(r"\b(I realized|I discovered|I learned|the truth is|here's the thing)\b", lower):
        score += 3
    filler_count = sum(lower.count(f) for f in FILLER)
    score -= min(filler_count * 0.35, 2)
    return score

def select_highlights(transcript, count):
    segments = transcript.get("segments") or []
    if len(segments) < 2:
        fail("Whisper produced too few speech segments to select coherent clips.")
    duration = float(transcript.get("duration") or segments[-1].get("end", 0))
    # Evaluate every speech-aligned window in the 40-100s range. Do not require
    # Whisper to emit short sentence-sized segments; its VAD may group long turns.
    candidates = []
    for i, first in enumerate(segments):
        start = float(first.get("start", 0))
        if start >= duration:
            continue
        for j in range(i, len(segments)):
            end = float(segments[j].get("end", start))
            length = end - start
            if length > 100:
                break
            if length < 40:
                continue
            selected = segments[i:j + 1]
            texts = [str(s.get("text", "")).strip() for s in selected if str(s.get("text", "")).strip()]
            joined = " ".join(texts)
            words = re.findall(r"[A-Za-z0-9']+", joined)
            if len(words) < 12:
                continue
            scores = [segment_score(t) for t in texts]
            opening = sum(scores[:min(4, len(scores))]) / max(1, min(4, len(scores)))
            density = sum(scores) / max(1, len(scores))
            punctuation = 1.5 if re.search(r"[.!?][\\"')\\]]?$", texts[-1]) else 0.0
            duration_fit = 2.0 - abs(length - 65.0) / 35.0
            total = opening * 2.0 + density * 1.2 + punctuation + duration_fit
            candidates.append({
                "title": re.sub(r"\\s+", " ", joined)[:72].strip() or "Selected highlight",
                "start_time": round(start, 3),
                "end_time": round(end, 3),
                "score": max(1, min(100, int(total * 2.2))),
                "hook_sentence": " ".join(texts[:2])[:240],
                "virality_reason": "Transcript-scored for opening strength, information density, and a complete speech passage.",
            })
    # Rank and select with overlap suppression. If the speech is continuous,
    # progressively relax the overlap threshold to still provide distinct clips.
    candidates.sort(key=lambda x: x["score"], reverse=True)
    chosen = []
    for threshold in (0.25, 0.50, 0.75):
        for item in candidates:
            if item in chosen:
                continue
            s, e = item["start_time"], item["end_time"]
            if any(min(e, x["end_time"]) - max(s, x["start_time"]) > threshold * min(e-s, x["end_time"]-x["start_time"]) for x in chosen):
                continue
            chosen.append(item)
            if len(chosen) >= count:
                break
        if len(chosen) >= count:
            break
    # Last-resort speech-aligned windows for sparse transcripts, spaced across
    # the actual speech range (not arbitrary fixed timestamp cuts).
    if len(chosen) < count:
        for i, first in enumerate(segments):
            start = float(first.get("start", 0))
            target_end = start + 65.0
            possible = [s for s in segments[i:] if 40 <= float(s.get("end", start)) - start <= 100]
            if not possible:
                continue
            last = min(possible, key=lambda s: abs(float(s["end"]) - target_end))
            end = float(last["end"])
            if any(min(end, x["end_time"]) - max(start, x["start_time"]) > 0.2 * min(end-start, x["end_time"]-x["start_time"]) for x in chosen):
                continue
            text = " ".join(str(s.get("text", "")) for s in segments[i:] if float(s.get("start", 0)) <= end)
            chosen.append({
                "title": re.sub(r"\\s+", " ", text)[:72].strip() or "Speech highlight",
                "start_time": round(start, 3), "end_time": round(end, 3),
                "score": 35, "hook_sentence": text[:240],
                "virality_reason": "Additional non-overlapping speech-aligned window; transcript was sparse.",
            })
            if len(chosen) >= count:
                break
    chosen.sort(key=lambda x: x["score"], reverse=True)
    if not chosen:
        fail("Transcript scoring could not find any valid speech-aligned highlight windows.")
    return chosen[:count], candidates


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source_video")
    parser.add_argument("--num-clips", type=int, default=5)
    parser.add_argument("--aspect-ratio", default="9:16")
    args = parser.parse_args()
    if not 1 <= args.num_clips <= 10:
        fail("--num-clips must be from 1 to 10.")
    source = str(Path(args.source_video).resolve())
    if not Path(source).is_file():
        fail(f"Source video does not exist: {source}")
    generator_dir = Path("ai-shorts").resolve()
    if not (generator_dir / "shorts_generator").is_dir():
        fail("AI YouTube Shorts Generator repository was not checked out into ai-shorts/.")
    import os, sys
    os.environ.setdefault("LOCAL_OUTPUT_DIR", "output/whisper-cache")
    os.environ.setdefault("LOCAL_WHISPER_MODEL", "base")
    os.environ.setdefault("LOCAL_WHISPER_DEVICE", "cpu")
    sys.path.insert(0, str(generator_dir))
    from shorts_generator.local.transcriber import transcribe_local
    from shorts_generator.local.clipper import crop_highlights_local

    print("[Whisper] Starting local transcription...", flush=True)
    transcript = transcribe_local(source)
    segments = transcript.get("segments") or []
    print(f"[Whisper] Complete: {len(segments)} timestamped segments; duration={transcript.get('duration', 0)}s", flush=True)
    if not segments:
        fail("Whisper returned no speech segments.")
    print("[Transcript selector] Scoring hook strength, information density, and complete speech passages...", flush=True)
    selected, candidates = select_highlights(transcript, args.num_clips)
    print(f"[Transcript selector] Evaluated {len(candidates)} candidates; selected {len(selected)} non-overlapping clips.", flush=True)
    Path("output").mkdir(exist_ok=True)
    Path("output/highlights.json").write_text(json.dumps({
        "source_video": source,
        "transcription": {"engine": "faster-whisper", "segments": segments, "duration": transcript.get("duration", 0)},
        "selection": {"engine": "local-transcript-scoring", "candidates": candidates, "selected": selected},
    }, indent=2), encoding="utf-8")

    print("[OpenCV cropper] Rendering selected clips with face-aware vertical framing...", flush=True)
    rendered = crop_highlights_local(source, selected, aspect_ratio=args.aspect_ratio, out_dir="clips")
    successful = [item for item in rendered if item.get("clip_url") and Path(item["clip_url"]).is_file()]
    if not successful:
        fail("Selected transcript highlights, but OpenCV cropper produced no clips.")

    normalized = []
    for item in successful:
        clip_path = Path(item["clip_url"])
        temp_path = clip_path.with_name(clip_path.stem + ".1080x1920.mp4")
        command = [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(clip_path),
            "-vf", "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(temp_path),
        ]
        try:
            subprocess.run(command, check=True)
            os.replace(temp_path, clip_path)
            probe = subprocess.check_output([
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=width,height", "-of", "json", str(clip_path)
            ], text=True)
            dims = json.loads(probe)["streams"][0]
            if dims.get("width") != 1080 or dims.get("height") != 1920:
                fail(f"Resolution validation failed for {clip_path}: {dims}")
            normalized.append(item)
            print(f"[Render] Verified 1080x1920: {clip_path}", flush=True)
        except Exception as exc:
            temp_path.unlink(missing_ok=True)
            fail(f"Could not normalize/verify {clip_path}: {exc}")
    print(f"[Complete] {len(normalized)} transcript-selected clips rendered.", flush=True)

if __name__ == "__main__":
    main()
