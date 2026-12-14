"""Conservative OCR inspection for deciding whether to add new captions.

This module does not alter video pixels: no blur, erasure, crop, mask, or
inpainting. It detects recurring multi-word on-screen text regions so the
renderer can preserve source captions and avoid duplicating them.
"""
from __future__ import annotations

from collections import Counter
from pathlib import Path

import cv2
import pytesseract
from pytesseract import Output


def _caption_lines(data: dict, width: int, height: int) -> list[tuple[int, int, int, int]]:
    grouped: dict[tuple[int, int, int], list[tuple[int, int, int, int]]] = {}
    count = len(data.get("text", []))
    for i in range(count):
        token = str(data.get("text", [""] * count)[i]).strip()
        try:
            confidence = float(data.get("conf", ["-1"] * count)[i])
            x, y = int(data["left"][i]), int(data["top"][i])
            w, h = int(data["width"][i]), int(data["height"][i])
            key = (int(data["block_num"][i]), int(data["par_num"][i]), int(data["line_num"][i]))
        except (KeyError, IndexError, TypeError, ValueError):
            continue
        if token and confidence >= 55 and w > 0 and h > 0:
            grouped.setdefault(key, []).append((x, y, w, h))
    boxes = []
    for words in grouped.values():
        if len(words) < 2:
            continue
        x1 = min(x for x, _, _, _ in words)
        y1 = min(y for _, y, _, _ in words)
        x2 = max(x + w for x, _, w, _ in words)
        y2 = max(y + h for _, y, _, h in words)
        line_w, line_h = x2 - x1, y2 - y1
        if line_w >= max(100, int(width * 0.13)) and max(10, int(height * 0.012)) <= line_h <= int(height * 0.10):
            boxes.append((x1, y1, x2, y2))
    return boxes


def inspect_source_captions(source: Path, soft_subtitle_streams: int = 0,
                            sample_interval_seconds: float = 0.5) -> dict:
    """Detect soft subtitle streams or recurring hardcoded text via sampled OCR.

    A hardcoded caption is inferred only when multi-word text recurs in a
    similar screen region across at least two sampled frames. OCR is a heuristic:
    it can miss stylized/animated captions and can mistake persistent signs for
    captions, so callers should keep the full frame regardless of this result.
    """
    if soft_subtitle_streams > 0:
        return {
            "has_captions": True, "caption_type": "soft_subtitle",
            "soft_subtitle_streams": int(soft_subtitle_streams),
            "ocr_samples": 0, "recurring_text_regions": 0,
            "action": "preserve_original_and_suppress_new_captions",
        }
    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot inspect caption presence in source segment: {source}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if fps <= 0 or width < 2 or height < 2:
        cap.release()
        raise RuntimeError("Source segment has invalid FPS or dimensions")
    stride = max(1, round(fps * sample_interval_seconds))
    hits: Counter[tuple[int, int]] = Counter()
    samples = frame_index = 0
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if frame_index % stride == 0:
                samples += 1
                data = pytesseract.image_to_data(
                    cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY),
                    output_type=Output.DICT, config="--oem 1 --psm 11",
                )
                for x1, y1, x2, y2 in _caption_lines(data, width, height):
                    hits[(round(((y1 + y2) / 2 / height) / 0.10),
                          round(((x1 + x2) / 2 / width) / 0.20))] += 1
            frame_index += 1
    finally:
        cap.release()
    recurring = sum(1 for count in hits.values() if count >= 2)
    found = recurring > 0
    return {
        "has_captions": found,
        "caption_type": "burned_in" if found else "none_detected",
        "soft_subtitle_streams": 0, "ocr_samples": samples,
        "recurring_text_regions": recurring,
        "action": "preserve_original_and_suppress_new_captions" if found else "add_whisper_captions",
    }
