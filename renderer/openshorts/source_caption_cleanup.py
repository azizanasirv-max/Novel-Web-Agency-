"""OCR mask generation and ProPainter temporal video inpainting.

This module never blurs, crops, overlays, or replaces caption areas with a flat
patch. It builds frame-wise masks from full-frame OCR and delegates reconstruction
to ProPainter's temporal video-inpainting model. A CUDA GPU is mandatory; there
is deliberately no OpenCV/blur fallback.
"""
from __future__ import annotations

from collections import defaultdict
from pathlib import Path
import os
import subprocess
import sys
import tempfile

import cv2
import numpy as np
import pytesseract
from pytesseract import Output


def caption_boxes_from_ocr(data: dict, width: int, height: int) -> list[tuple[int, int, int, int]]:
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
        if token and confidence >= 55 and w > 0 and h > 0:
            grouped[key].append((token, x, y, w, h))
    boxes = []
    for words in grouped.values():
        if len(words) < 2:
            continue
        x1 = min(v[1] for v in words)
        y1 = min(v[2] for v in words)
        x2 = max(v[1] + v[3] for v in words)
        y2 = max(v[2] + v[4] for v in words)
        line_w, line_h = x2 - x1, y2 - y1
        if line_w < max(100, int(width * 0.13)):
            continue
        if line_h < max(10, int(height * 0.012)) or line_h > int(height * 0.10):
            continue
        px, py = max(12, int(width * 0.014)), max(10, int(height * 0.014))
        boxes.append((max(0, x1-px), max(0, y1-py), min(width, x2+px), min(height, y2+py)))
    return boxes


def build_inpaint_mask(boxes: list[tuple[int, int, int, int]], width: int, height: int) -> np.ndarray:
    mask = np.zeros((height, width), dtype=np.uint8)
    for x1, y1, x2, y2 in boxes:
        if x2 > x1 and y2 > y1:
            mask[y1:y2, x1:x2] = 255
    if np.any(mask):
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        mask = cv2.dilate(mask, kernel, iterations=1)
    return mask


def generate_frame_masks(source: Path, mask_dir: Path, sample_interval_seconds: float = 0.20) -> dict:
    if sample_interval_seconds <= 0:
        raise ValueError("sample_interval_seconds must be positive")
    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open source segment for caption-mask generation: {source}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if fps <= 0 or width < 2 or height < 2:
        cap.release()
        raise RuntimeError("Source video has invalid FPS or dimensions")
    mask_dir.mkdir(parents=True, exist_ok=True)
    sample_every = max(1, round(fps * sample_interval_seconds))
    frame_index = sampled_frames = detections = 0
    active_boxes: list[tuple[int, int, int, int]] = []
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if frame_index % sample_every == 0:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                ocr = pytesseract.image_to_data(
                    gray, output_type=Output.DICT, config="--oem 1 --psm 6"
                )
                active_boxes = caption_boxes_from_ocr(ocr, width, height)
                sampled_frames += 1
                detections += len(active_boxes)
            mask = build_inpaint_mask(active_boxes, width, height)
            target = mask_dir / f"{frame_index:08d}.png"
            if not cv2.imwrite(str(target), mask):
                raise RuntimeError(f"Could not write frame mask: {target}")
            frame_index += 1
    finally:
        cap.release()
    if frame_index == 0:
        raise RuntimeError("No frames were read for caption-mask generation")
    if detections == 0:
        raise RuntimeError(
            "OCR found no reliable multi-word caption lines. Refusing to alter the video."
        )
    return {
        "frames": frame_index,
        "sampled_frames": sampled_frames,
        "caption_line_detections": detections,
        "fps": fps,
        "width": width,
        "height": height,
        "mask_frames": frame_index,
    }


def clean_caption_regions(source: Path, destination: Path, sample_interval_seconds: float = 0.20) -> dict:
    """Remove captions with ProPainter in overlapping temporal chunks."""
    import json
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError(
            "ProPainter caption removal requires a CUDA GPU. No blur or spatial "
            "fallback is permitted; configure a GPU-capable GitHub Actions runner."
        )
    props = torch.cuda.get_device_properties(0)
    vram_gb = props.total_memory / (1024 ** 3)
    if vram_gb < 12:
        raise RuntimeError(
            f"ProPainter requires at least 12 GB VRAM; detected {vram_gb:.1f} GB on {props.name}."
        )
    root = Path(os.environ.get("PROPAINTER_ROOT", "/opt/ProPainter"))
    inference = root / "inference_propainter.py"
    if not inference.is_file():
        raise RuntimeError(f"ProPainter installation not found: {inference}")

    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open selected horizontal source: {source}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()
    if fps <= 0 or total_frames <= 0:
        raise RuntimeError("Selected source has invalid FPS or frame count")

    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="caption_inpaint_") as work:
        work_dir = Path(work)
        all_masks = work_dir / "all_masks"
        mask_meta = generate_frame_masks(source, all_masks, sample_interval_seconds)
        chunk_frames = max(96, round(fps * 6))
        overlap = max(12, round(fps * 0.6))
        core_frames = chunk_frames - 2 * overlap
        if core_frames <= 0:
            raise RuntimeError("Invalid ProPainter chunk/overlap configuration")
        core_ranges = []
        core_start = 0
        while core_start < total_frames:
            core_end = min(total_frames, core_start + core_frames)
            chunk_start = max(0, core_start - overlap)
            chunk_end = min(total_frames, core_end + overlap)
            core_ranges.append((core_start, core_end, chunk_start, chunk_end))
            core_start = core_end

        core_outputs = []
        for index, (core_start, core_end, chunk_start, chunk_end) in enumerate(core_ranges):
            chunk_dir = work_dir / f"chunk_{index:04d}"
            chunk_dir.mkdir()
            chunk_video = chunk_dir / "input.mp4"
            chunk_masks = chunk_dir / "masks"
            chunk_masks.mkdir()
            writer = cv2.VideoWriter(
                str(chunk_video), cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height)
            )
            if not writer.isOpened():
                raise RuntimeError("Could not create ProPainter input chunk")
            cap = cv2.VideoCapture(str(source))
            cap.set(cv2.CAP_PROP_POS_FRAMES, chunk_start)
            frame_index = chunk_start
            try:
                while frame_index < chunk_end:
                    ok, frame = cap.read()
                    if not ok:
                        raise RuntimeError(f"Unexpected EOF at source frame {frame_index}")
                    writer.write(frame)
                    mask_src = all_masks / f"{frame_index:08d}.png"
                    mask_dst = chunk_masks / f"{frame_index-chunk_start:08d}.png"
                    if not mask_src.is_file() or not mask_dst.parent.exists():
                        raise RuntimeError(f"Missing OCR mask for frame {frame_index}")
                    if not cv2.imwrite(str(mask_dst), cv2.imread(str(mask_src), cv2.IMREAD_GRAYSCALE)):
                        raise RuntimeError(f"Could not copy mask for frame {frame_index}")
                    frame_index += 1
            finally:
                cap.release()
                writer.release()

            output_root = chunk_dir / "results"
            resize_ratio = min(1.0, 960.0 / max(width, height))
            subprocess.run([
                sys.executable, str(inference),
                "--video", str(chunk_video),
                "--mask", str(chunk_masks),
                "--output", str(output_root),
                "--resize_ratio", f"{resize_ratio:.5f}",
                "--subvideo_length", "50",
                "--neighbor_length", "10",
                "--ref_stride", "10",
                "--fp16",
            ], cwd=str(root), check=True)
            inpainted = output_root / "input" / "inpaint_out.mp4"
            if not inpainted.is_file() or inpainted.stat().st_size < 10_000:
                raise RuntimeError(f"ProPainter chunk {index} produced no usable output")

            local_keep_start = core_start - chunk_start
            local_keep_end = core_end - chunk_start
            core_video = work_dir / f"core_{index:04d}.mp4"
            subprocess.run([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(inpainted),
                "-vf", f"trim=start_frame={local_keep_start}:end_frame={local_keep_end},setpts=PTS-STARTPTS",
                "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "16",
                "-pix_fmt", "yuv420p", str(core_video),
            ], check=True)
            if not core_video.is_file() or core_video.stat().st_size < 10_000:
                raise RuntimeError(f"Could not extract clean core from ProPainter chunk {index}")
            core_outputs.append(core_video)

        concat_list = work_dir / "concat.txt"
        concat_list.write_text(
            "".join(f"file '{p.as_posix()}'\n" for p in core_outputs), encoding="utf-8"
        )
        joined = work_dir / "joined_video.mp4"
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-f", "concat", "-safe", "0", "-i", str(concat_list),
            "-c", "copy", str(joined),
        ], check=True)
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(joined), "-i", str(source),
            "-map", "0:v:0", "-map", "1:a?",
            "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
            "-shortest", "-movflags", "+faststart", str(destination),
        ], check=True)

    if not destination.is_file() or destination.stat().st_size < 20_000:
        raise RuntimeError("Caption removal did not produce a usable output video")
    return {
        "method": "propainter-temporal-video-inpainting",
        "detector": "tesseract-full-frame-ocr",
        "frames_processed": mask_meta["frames"],
        "frames_inpainted": mask_meta["frames"],
        "sampled_frames": mask_meta["sampled_frames"],
        "caption_line_detections": mask_meta["caption_line_detections"],
        "chunk_count": len(core_ranges),
        "chunk_core_frames": core_frames,
        "chunk_overlap_frames": overlap,
        "processing_resolution": "max_dimension_960",
        "blur_used": False,
        "crop_used": False,
        "temporal_model": True,
        "gpu": props.name,
        "gpu_vram_gb": round(vram_gb, 1),
    }
