"""Burn synchronized Whisper word captions and a timed hook into reframed clips.

Whisper timestamps are absolute source-video seconds; this module converts them
into the selected clip's local timeline. It performs no transcription.
"""
from __future__ import annotations

import json
import re
import textwrap
from pathlib import Path


def load_whisper_words(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    raw = data.get("words") if isinstance(data, dict) else None
    if not isinstance(raw, list) or not raw:
        raw = []
        if isinstance(data, dict):
            for segment in data.get("segments", []):
                raw.extend(segment.get("words") or [])
    words = []
    for item in raw:
        text = str(item.get("text") or item.get("word") or "").strip()
        try:
            start, end = float(item["start"]), float(item["end"])
        except (KeyError, TypeError, ValueError):
            continue
        if text and start >= 0 and end >= start:
            words.append({"text": text, "start": start, "end": end})
    words.sort(key=lambda w: (w["start"], w["end"]))
    if not words:
        raise ValueError(f"No usable word-level timestamps found in {path}")
    return words


def words_for_clip(words: list[dict], source_start: float, source_end: float) -> list[dict]:
    selected = []
    for word in words:
        start, end = float(word["start"]), float(word["end"])
        if end <= source_start or start >= source_end:
            continue
        local_start = max(0.0, start - source_start)
        local_end = min(source_end - source_start, end - source_start)
        if local_end <= local_start:
            local_end = min(source_end - source_start, local_start + 0.06)
        if local_end > local_start:
            selected.append({"text": word["text"], "start": local_start, "end": local_end})
    if not selected:
        raise ValueError(
            f"No Whisper words overlap selected clip interval {source_start:.3f}-{source_end:.3f}s"
        )
    return selected


def _ass_time(seconds: float) -> str:
    total_cs = max(0, round(seconds * 100))
    hours, remainder = divmod(total_cs, 360000)
    minutes, remainder = divmod(remainder, 6000)
    whole_seconds, centiseconds = divmod(remainder, 100)
    return f"{hours}:{minutes:02d}:{whole_seconds:02d}.{centiseconds:02d}"


def _safe_text(value: str) -> str:
    return str(value).replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\n", " ")



def _split_two_lines(words: list[str], max_chars: int = 30) -> list[list[str]]:
    """Balance words over at most two lines; hard-wrap only an overlong token."""
    tokens = []
    for word in words:
        while len(word) > max_chars:
            tokens.append(word[:max_chars])
            word = word[max_chars:]
        if word:
            tokens.append(word)
    if not tokens:
        return [[]]
    if len(tokens) == 1:
        return [tokens]
    candidates = []
    for split in range(1, len(tokens)):
        left, right = tokens[:split], tokens[split:]
        left_len = len(" ".join(left))
        right_len = len(" ".join(right))
        candidates.append((max(left_len, right_len), abs(left_len - right_len), split))
    _, _, best = min(candidates)
    return [tokens[:best], tokens[best:]]


def _chunks(words: list[dict], max_words: int = 4) -> list[list[dict]]:
    result, current = [], []
    for word in words:
        current.append(word)
        if len(current) >= max_words or re.search(r"[.!?,;:]$", word["text"]):
            result.append(current)
            current = []
    if current:
        result.append(current)
    return result


def build_ass(words: list[dict], *, title: str = "", caption_style: str = "karaoke",
              caption_position: str = "bottom", hook_enabled: bool = True,
              hook_position: str = "top", hook_duration: float = 3.0,
              width: int = 1080, height: int = 1920) -> str:
    if caption_style not in {"karaoke", "clean", "none"}:
        raise ValueError("caption_style must be karaoke, clean, or none")
    if caption_position not in {"top", "center", "bottom"}:
        raise ValueError("caption_position must be top, center, or bottom")
    if hook_position not in {"top", "bottom"}:
        raise ValueError("hook_position must be top or bottom")
    if not 1.0 <= float(hook_duration) <= 10.0:
        raise ValueError("hook_duration must be between 1 and 10 seconds")

    caption_alignment = {"bottom": 2, "center": 5, "top": 8}[caption_position]
    hook_alignment = 8 if hook_position == "top" else 2
    lines = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {width}",
        f"PlayResY: {height}", "WrapStyle: 2", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Caption,DejaVu Sans,56,&H00FFFFFF,&H0000FFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,{caption_alignment},96,96,{260 if caption_position == hook_position else 180},1",
        f"Style: Hook,DejaVu Sans,54,&H00FFFFFF,&H0000FFFF,&H00101010,&H90000000,-1,0,0,0,100,100,0,0,3,2,1,{hook_alignment},96,96,130,1",
        "", "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    if caption_style != "none":
        for chunk in _chunks(words):
            start = chunk[0]["start"]
            end = max(start + 0.08, chunk[-1]["end"])
            lines_of_words = _split_two_lines([w["text"] for w in chunk], max_chars=26)
            if caption_style == "karaoke":
                parts_by_line = []
                word_index = 0
                for line_words in lines_of_words:
                    parts = []
                    for _ in line_words:
                        word = chunk[word_index]
                        next_start = (
                            chunk[word_index + 1]["start"]
                            if word_index + 1 < len(chunk) else word["end"]
                        )
                        duration_cs = max(1, round(max(0.01, next_start - word["start"]) * 100))
                        parts.append(f"{{\\k{duration_cs}}}{_safe_text(word['text'])}")
                        word_index += 1
                    parts_by_line.append(" ".join(parts))
                text = r"\N".join(parts_by_line)
            else:
                text = r"\N".join(
                    " ".join(_safe_text(w) for w in line_words)
                    for line_words in lines_of_words
                )
            lines.append(
                f"Dialogue: 0,{_ass_time(start)},{_ass_time(end)},Caption,,0,0,0,,{text}"
            )

    if hook_enabled and title.strip():
        hook_lines = _split_two_lines(title.strip().split(), max_chars=30)
        hook = r"\N".join(" ".join(_safe_text(word) for word in line) for line in hook_lines)
        lines.append(
            f"Dialogue: 1,0:00:00.00,{_ass_time(hook_duration)},Hook,,0,0,0,,{hook}"
        )
    return "\n".join(lines) + "\n"


def write_clip_ass(transcript_path: Path, clip: dict, output_path: Path, **style) -> int:
    words = load_whisper_words(transcript_path)
    selected = words_for_clip(
        words, float(clip["source_start_seconds"]), float(clip["source_end_seconds"])
    )
    output_path.write_text(build_ass(selected, title=clip.get("title", ""), **style), encoding="utf-8")
    return len(selected)
