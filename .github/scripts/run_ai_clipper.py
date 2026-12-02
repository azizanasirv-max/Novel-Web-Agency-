#!/usr/bin/env python3
"""Transcript-assisted AI clip selection and smart reframing.

Audio is transcribed locally with faster-whisper. When OPENROUTER_API_KEY is
configured, short candidate transcript excerpts are sent to OpenRouter for one
ranking request; sampled frames are separately sent to the configured vision
model for composition planning. Audio files are never uploaded.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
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


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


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
    return score - min(filler_count * 0.35, 2)


def _ends_sentence(text):
    return bool(re.search(r"""[.!?]["\')\\]]?$""", str(text).strip()))


def _refine_window(segments, first_index, last_index, duration):
    # Keep a complete thought: recover a short lead-in when the chosen first
    # Whisper segment begins mid-sentence, and carry the ending to punctuation.
    first = first_index
    last = last_index
    raw_start = float(segments[first].get("start", 0))
    raw_end = float(segments[last].get("end", raw_start))

    while first > 0:
        previous = segments[first - 1]
        gap = raw_start - float(previous.get("end", raw_start))
        if gap > 1.15 or raw_start - float(previous.get("start", raw_start)) > 2.8:
            break
        if _ends_sentence(previous.get("text", "")):
            break
        first -= 1
        raw_start = float(segments[first].get("start", raw_start))

    while last + 1 < len(segments) and not _ends_sentence(segments[last].get("text", "")):
        following = segments[last + 1]
        gap = float(following.get("start", raw_end)) - raw_end
        if gap > 1.15 or float(following.get("end", raw_end)) - raw_end > 3.8:
            break
        last += 1
        raw_end = float(segments[last].get("end", raw_end))

    # A tiny amount of natural breathing room prevents hard syllable cuts.
    start = max(0.0, float(segments[first].get("start", 0)) - 0.18)
    end = min(duration, float(segments[last].get("end", raw_end)) + 0.28)
    return first, last, start, end


def select_with_openrouter(candidates, count):
    """Use one compact OpenRouter request to rank transcript-derived candidates."""
    key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not key:
        print("[Selector] OPENROUTER_API_KEY missing; using local ranking.", flush=True)
        return None

    import requests

    model = os.getenv("OPENROUTER_SELECTION_MODEL", "google/gemma-4-26b-a4b-it:free").strip()
    # Keep one request small and predictable: send only the strongest local
    # candidates, not the full transcript or the audio.
    shortlist = candidates[:80]
    if not shortlist:
        return None
    compact = [
        {
            "id": i,
            "start": round(float(item["start_time"]), 1),
            "end": round(float(item["end_time"]), 1),
            "duration": round(float(item["end_time"]) - float(item["start_time"]), 1),
            "hook": str(item.get("hook_sentence", ""))[:220],
            "context": str(item.get("title", ""))[:100],
            "pre_score": int(item.get("score", 0)),
        }
        for i, item in enumerate(shortlist)
    ]
    prompt = (
        "Choose the best independent short-video moments from these transcript candidates. "
        "Prioritize a compelling opening, a self-contained idea, clear context, useful or "
        "entertaining payoff, and a clean ending. Avoid incomplete sentences, repeated "
        "moments, near-duplicates, weak context, and clips that depend on missing setup. "
        f"Return exactly {count} candidate IDs when possible, in best-first order. "
        "Do not invent timestamps or IDs. Return JSON only as {\"selected_ids\":[integer,...]}.\n"
        + json.dumps(compact, ensure_ascii=False, separators=(",", ":"))
    )
    try:
        response = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Authorization": "Bearer " + key,
                "Content-Type": "application/json",
                "HTTP-Referer": "https://github.com/azizanasirv-max/Novel-Web-Agency-",
                "X-Title": "Cloud Clipper Moment Selector",
            },
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": "You are a precise short-form video editor. Rank only the supplied candidate IDs."},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.1,
                "max_tokens": 300,
                "response_format": {"type": "json_object"},
            },
            timeout=(15, 90),
        )
        if response.status_code == 429:
            print("[Selector] OpenRouter rate limit/quota reached; using local ranking.", flush=True)
            return None
        response.raise_for_status()
        payload = response.json()
        raw = payload["choices"][0]["message"]["content"]
        if isinstance(raw, list):
            raw = "".join(part.get("text", "") for part in raw if isinstance(part, dict))
        parsed = json.loads(str(raw).strip())
        ids = parsed.get("selected_ids", [])
        chosen, seen = [], set()
        for candidate_id in ids:
            if isinstance(candidate_id, bool) or not isinstance(candidate_id, int):
                continue
            if candidate_id < 0 or candidate_id >= len(shortlist) or candidate_id in seen:
                continue
            item = shortlist[candidate_id]
            start, end = item["start_time"], item["end_time"]
            overlap = any(
                min(end, other["end_time"]) - max(start, other["start_time"])
                > 0.35 * min(end - start, other["end_time"] - other["start_time"])
                for other in chosen
            )
            if overlap:
                continue
            chosen.append(item)
            seen.add(candidate_id)
            if len(chosen) >= count:
                break
        if len(chosen) < count:
            for item in candidates:
                if item in chosen:
                    continue
                start, end = item["start_time"], item["end_time"]
                if any(
                    min(end, other["end_time"]) - max(start, other["start_time"])
                    > 0.35 * min(end - start, other["end_time"] - other["start_time"])
                    for other in chosen
                ):
                    continue
                chosen.append(item)
                if len(chosen) >= count:
                    break
        if not chosen:
            print("[Selector] OpenRouter returned no valid candidate IDs; using local ranking.", flush=True)
            return None
        print(f"[Selector] OpenRouter ranked {len(shortlist)} candidates with {model}; selected {len(chosen)}.", flush=True)
        return chosen
    except Exception as exc:
        print("[Selector] OpenRouter request failed (" + type(exc).__name__ + "); using local ranking.", flush=True)
        return None


def select_highlights(transcript, count):
    segments = transcript.get("segments") or []
    if len(segments) < 2:
        fail("Whisper produced too few speech segments to select coherent clips.")
    duration = float(transcript.get("duration") or segments[-1].get("end", 0))
    candidates = []
    for i, first_segment in enumerate(segments):
        if float(first_segment.get("start", 0)) >= duration:
            continue
        for j in range(i, len(segments)):
            first, last, start, end = _refine_window(segments, i, j, duration)
            length = end - start
            if length > 100:
                break
            if length < 18:
                continue
            selected = segments[first:last + 1]
            texts = [str(item.get("text", "")).strip() for item in selected if str(item.get("text", "")).strip()]
            joined = " ".join(texts)
            if len(re.findall(r"[A-Za-z0-9']+", joined)) < 12:
                continue
            scores = [segment_score(t) for t in texts]
            opening_text = " ".join(texts[:2]).strip()
            opening_words = re.findall(r"[A-Za-z']+", opening_text.lower())
            opening = sum(scores[:min(3, len(scores))]) / max(1, min(3, len(scores)))
            if opening_words and opening_words[0] in {"and", "but", "so", "because", "then", "which", "that", "or", "um", "uh"}:
                opening -= 2.5
            if opening_text and opening_text[0].islower():
                opening -= 0.8
            density = sum(scores) / max(1, len(scores))
            punctuation = 2.0 if _ends_sentence(texts[-1]) else 0.0
            duration_fit = 2.0 - abs(length - 55.0) / 42.0
            # Opening quality is weighted more heavily; complete endings are rewarded.
            total = opening * 2.7 + density * 1.0 + punctuation * 1.8 + duration_fit
            candidates.append({
                "title": re.sub(r"\s+", " ", joined)[:72].strip() or "Selected highlight",
                "start_time": round(start, 3),
                "end_time": round(end, 3),
                "score": max(1, min(100, int(total * 2.0))),
                "hook_sentence": " ".join(texts[:2])[:240],
                "virality_reason": "Scored for a strong opening, a complete spoken thought, information density and a sentence-complete ending.",
            })
    candidates.sort(key=lambda item: item["score"], reverse=True)
    chosen = []
    for threshold in (0.25, 0.50, 0.75):
        for item in candidates:
            if item in chosen:
                continue
            start, end = item["start_time"], item["end_time"]
            if any(
                min(end, chosen_item["end_time"]) - max(start, chosen_item["start_time"])
                > threshold * min(end - start, chosen_item["end_time"] - chosen_item["start_time"])
                for chosen_item in chosen
            ):
                continue
            chosen.append(item)
            if len(chosen) >= count:
                break
        if len(chosen) >= count:
            break
    chosen.sort(key=lambda item: item["score"], reverse=True)
    if not chosen:
        fail("Transcript scoring could not find valid speech-aligned highlight windows.")
    return chosen[:count], candidates

def _wrap_caption(text, width=22):
    # Hard-wrap long tokens as well as normal phrases so ASS never clips
    # unbroken URLs, usernames, or unusually long words at the frame edges.
    words = re.findall(r"\\S+", str(text).strip())
    lines, current = [], ""
    for original in words:
        word = original
        while len(word) > width:
            if current:
                lines.append(current)
                current = ""
            lines.append(word[:width])
            word = word[width:]
        candidate = (current + " " + word).strip()
        if len(candidate) > width and current:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return "\\n".join(lines)

def write_clip_captions(segments, clip, output_path):
    start, end = float(clip["start_time"]), float(clip["end_time"])
    selected = [
        item for item in segments
        if float(item.get("end", 0)) > start and float(item.get("start", 0)) < end
        and str(item.get("text", "")).strip()
    ]
    groups, current = [], []
    for item in selected:
        current.append(item)
        joined = " ".join(str(part.get("text", "")).strip() for part in current)
        span = float(current[-1].get("end", 0)) - float(current[0].get("start", 0))
        if re.search(r"""[.!?]["')\]]?$""", joined) or span >= 2.8 or len(re.findall(r"\S+", joined)) >= 7:
            groups.append(current)
            current = []
    if current:
        groups.append(current)

    def stamp(seconds):
        millis = max(0, int(round(seconds * 1000)))
        hours, millis = divmod(millis, 3600000)
        minutes, millis = divmod(millis, 60000)
        seconds_int, millis = divmod(millis, 1000)
        return f"{hours:02d}:{minutes:02d}:{seconds_int:02d},{millis:03d}"

    blocks = []
    for index, group in enumerate(groups, 1):
        cue_start = max(0.0, float(group[0].get("start", start)) - start)
        cue_end = min(end - start, float(group[-1].get("end", end)) - start)
        if cue_end <= cue_start:
            continue
        caption_text = _wrap_caption(" ".join(str(part.get("text", "")).strip() for part in group))
        blocks.append(f"{index}\n{stamp(cue_start)} --> {stamp(cue_end)}\n{caption_text}")
    Path(output_path).write_text("\n\n".join(blocks) + ("\n" if blocks else ""), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source_video")
    parser.add_argument("--num-clips", type=int, default=5)
    parser.add_argument("--aspect-ratio", default="9:16")
    args = parser.parse_args()
    if not 1 <= args.num_clips <= 10:
        fail("--num-clips must be from 1 to 10.")
    source = Path(args.source_video).resolve()
    if not source.is_file():
        fail(f"Source video does not exist: {source}")
    if args.aspect_ratio != "9:16":
        fail("This smart reframe build currently supports 9:16 output only.")

    import faster_whisper
    from faster_whisper import WhisperModel

    cache_dir = Path("output/whisper-cache")
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_path = cache_dir / "transcript.json"
    source_hash = sha256_file(source)
    transcript = None
    if cache_path.exists():
        try:
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
            if cached.get("source_sha256") == source_hash and cached.get("transcript", {}).get("segments"):
                transcript = cached["transcript"]
                print("[Whisper] Reusing transcript cache; no transcription rerun.", flush=True)
        except (ValueError, OSError, KeyError):
            transcript = None

    if transcript is None:
        model_name = os.getenv("LOCAL_WHISPER_MODEL", "base")
        device = os.getenv("LOCAL_WHISPER_DEVICE", "cpu")
        compute_type = "int8" if device == "cpu" else "float16"
        print(f"[Whisper] Local transcription: model={model_name}, device={device}, compute={compute_type}", flush=True)
        model = WhisperModel(model_name, device=device, compute_type=compute_type)
        segments_iter, info = model.transcribe(
            str(source), beam_size=3, vad_filter=True,
            condition_on_previous_text=False,
        )
        segments = [
            {"start": float(s.start), "end": float(s.end), "text": (s.text or "").strip()}
            for s in segments_iter
        ]
        transcript = {
            "duration": float(getattr(info, "duration", 0.0)) or (segments[-1]["end"] if segments else 0.0),
            "segments": segments,
            "language": getattr(info, "language", None),
        }
        if not segments:
            fail("Whisper returned no speech segments.")
        cache_path.write_text(json.dumps({
            "source_sha256": source_hash, "transcript": transcript
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[Whisper] Cached {len(segments)} transcript segments.", flush=True)

    print("[Selector] Building speech-aligned candidates...", flush=True)
    selected, candidates = select_highlights(transcript, args.num_clips)
    ai_selected = select_with_openrouter(candidates, args.num_clips)
    if ai_selected:
        selected = ai_selected
        selection_engine = "openrouter-transcript-ranking-with-local-candidate-generation"
    else:
        selection_engine = "local-transcript-scoring-fallback"
    Path("output/highlights.json").write_text(json.dumps({
        "source_video": str(source),
        "privacy": {
            "transcript_candidate_excerpts_sent_to_openrouter": bool(os.getenv("OPENROUTER_API_KEY", "").strip()),
            "audio_uploaded": False,
            "transcription": "local_faster_whisper",
            "visual_analysis": "sampled_frames_via_openrouter_with_local_fallback",
        },
        "transcription": {
            "engine": "faster-whisper",
            "language": transcript.get("language"),
            "segments": transcript["segments"],
            "duration": transcript.get("duration", 0),
        },
        "selection": {
            "engine": selection_engine,
            "candidates": candidates,
            "selected": selected,
        },
    }, ensure_ascii=False, indent=2), encoding="utf-8")


    from visual_analysis import analyse as analyse_visuals
    visual_cache = Path("output/visual-analysis.json")
    visual_plans = analyse_visuals(source, selected, visual_cache)
    plan_path = Path("output/visual-plans.json")
    plan_path.write_text(json.dumps(visual_plans, ensure_ascii=False, indent=2), encoding="utf-8")

    Path("clips").mkdir(exist_ok=True)
    script = Path(".github/scripts/smart_reframe.py").resolve()
    rendered = []
    for index, item in enumerate(selected, 1):
        output = Path("clips") / f"short_{index:02d}.mp4"
        captions = Path("clips") / f"captions_{index:02d}.srt"
        write_clip_captions(transcript["segments"], item, captions)
        print(
            f"[Smart reframe] {index}/{len(selected)} "
            f"{item['start_time']:.2f}s–{item['end_time']:.2f}s: {item['title']}",
            flush=True,
        )
        subprocess.run([
            sys.executable, str(script),
            "--input", str(source),
            "--output", str(output),
            "--start", str(item["start_time"]),
            "--end", str(item["end_time"]),
            "--plan", str(plan_path),
            "--clip-index", str(index - 1),
            "--captions", str(captions),
            "--crf", "20",
            "--preset", "veryfast",
        ], check=True)
        rendered.append(str(output))

    if not rendered:
        fail("No clips were rendered.")
    print(f"[Complete] {len(rendered)} clips rendered at 1080x1920.", flush=True)


if __name__ == "__main__":
    main()
