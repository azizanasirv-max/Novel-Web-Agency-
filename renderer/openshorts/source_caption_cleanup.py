"""OCR-guided cleanup of burned-in source captions at their actual on-screen position."""
from __future__ import annotations
from collections import defaultdict
from pathlib import Path
import cv2
import pytesseract
from pytesseract import Output

def caption_boxes_from_ocr(data: dict, width: int, height: int) -> list[tuple[int, int, int, int]]:
    """Return plausible multi-word subtitle-line boxes, without a fixed vertical zone."""
    grouped = defaultdict(list)
    count = len(data.get("text", []))
    for i in range(count):
        token = str(data["text"][i]).strip()
        try:
            confidence = float(data.get("conf", ["-1"] * count)[i])
            x, y = int(data["left"][i]), int(data["top"][i])
            w, h = int(data["width"][i]), int(data["height"][i])
            key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
        except (KeyError, IndexError, TypeError, ValueError):
            continue
        if token and confidence >= 42 and w > 0 and h > 0:
            grouped[key].append((token, x, y, w, h))
    boxes = []
    for words in grouped.values():
        if len(words) < 2:
            continue
        x1, y1 = min(v[1] for v in words), min(v[2] for v in words)
        x2 = max(v[1] + v[3] for v in words)
        y2 = max(v[2] + v[4] for v in words)
        line_w, line_h = x2 - x1, y2 - y1
        if line_w < max(100, int(width * 0.13)):
            continue
        if line_h < max(10, int(height * 0.012)) or line_h > int(height * 0.10):
            continue
        px, py = max(10, int(width * 0.012)), max(8, int(height * 0.012))
        boxes.append((max(0, x1-px), max(0, y1-py), min(width, x2+px), min(height, y2+py)))
    return boxes

def clean_caption_regions(source: Path, destination: Path, sample_interval_seconds: float = 0.40) -> dict:
    """Blur OCR text rectangles on sampled frames; their y-position is detected per frame."""
    capture = cv2.VideoCapture(str(source))
    if not capture.isOpened():
        raise RuntimeError(f"Cannot open source segment: {source}")
    fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
    width, height = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if fps <= 0 or width < 2 or height < 2:
        capture.release()
        raise RuntimeError("Source segment has invalid frame rate or dimensions")
    writer = cv2.VideoWriter(str(destination), cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height))
    if not writer.isOpened():
        capture.release()
        raise RuntimeError("Could not create OCR-cleaned intermediate video")
    sample_every = max(1, round(fps * sample_interval_seconds))
    frame_index, detections, active_boxes = 0, 0, []
    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            if frame_index % sample_every == 0:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                data = pytesseract.image_to_data(gray, output_type=Output.DICT, config="--oem 1 --psm 6")
                active_boxes = caption_boxes_from_ocr(data, width, height)
                detections += len(active_boxes)
            for x1, y1, x2, y2 in active_boxes:
                roi = frame[y1:y2, x1:x2]
                if roi.size:
                    kh = min(41, max(3, (roi.shape[0] // 2) * 2 + 1))
                    kw = min(41, max(3, (roi.shape[1] // 2) * 2 + 1))
                    if kh % 2 == 0: kh -= 1
                    if kw % 2 == 0: kw -= 1
                    frame[y1:y2, x1:x2] = cv2.GaussianBlur(roi, (kw, kh), 0)
            writer.write(frame)
            frame_index += 1
    finally:
        capture.release()
        writer.release()
    if frame_index == 0 or not destination.is_file() or destination.stat().st_size < 1000:
        raise RuntimeError("OCR cleanup produced no usable video")
    return {"detector":"tesseract-ocr-full-frame","frames_processed":frame_index,
            "sample_interval_seconds":sample_interval_seconds,"caption_line_detections":detections,
            "position_policy":"per-frame OCR boxes; no fixed vertical band"}
