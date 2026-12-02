#!/usr/bin/env python3
"""AI-guided single-crop or split-screen 9:16 renderer with local CV fallback."""
import argparse
import json
import math
import subprocess
from pathlib import Path
import cv2
import numpy as np


def clamp(value, low, high):
    return max(low, min(high, value))


def smooth(values, alpha=0.24):
    if not values:
        return []
    out = [values[0]]
    for value in values[1:]:
        out.append(out[-1] + alpha * (value - out[-1]))
    return out


def expression(points):
    if len(points) <= 1:
        return f"{points[0][1]:.2f}" if points else "0"
    pieces = []
    for i in range(len(points) - 1):
        t0, v0 = points[i]
        t1, v1 = points[i + 1]
        span = max(0.001, t1 - t0)
        part = f"({v0:.2f}+({v1-v0:.2f})*(t-{t0:.3f})/{span:.3f})"
        pieces.append(f"if(lt(t,{t1:.3f}),{part},")
    pieces.append(f"{points[-1][1]:.2f}")
    return "".join(pieces) + ")" * (len(points) - 1)


def load_plan(path, clip_index):
    if not path:
        return []
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return data.get(str(clip_index), [])
    except Exception:
        return []


def ai_crop_points(plan, width, height, crop_w, crop_h):
    points = []
    for frame in plan:
        targets = frame.get("targets", [])
        if not targets:
            continue
        # Union important targets that can fit. Priority weights the centre.
        boxes = []
        for target in targets:
            x, y, w, h = target["bbox"]
            boxes.append((x * width, y * height, w * width, h * height, target["priority"]))
        left = min(b[0] for b in boxes)
        top = min(b[1] for b in boxes)
        right = max(b[0] + b[2] for b in boxes)
        bottom = max(b[1] + b[3] for b in boxes)
        total = sum(b[4] for b in boxes) or 1
        cx = sum((b[0] + b[2] / 2) * b[4] for b in boxes) / total
        cy = sum((b[1] + b[3] / 2) * b[4] for b in boxes) / total
        # If the combined visual span fits, centre the complete composition.
        if right - left <= crop_w * 0.92 and bottom - top <= crop_h * 0.92:
            cx, cy = (left + right) / 2, (top + bottom) / 2
        points.append((float(frame["timestamp"]), cx - crop_w / 2, cy - crop_h / 2))
    if not points:
        return []
    xs = smooth([p[1] for p in points])
    ys = smooth([p[2] for p in points])
    return [(points[i][0], xs[i], ys[i]) for i in range(len(points))]


def detect_content_bounds(video, start, end, width, height, sample_fps):
    """Detect persistent near-black letterbox/pillarbox borders over sampled frames."""
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        return 0, 0, width, height
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    first, last = int(start * fps), max(int(start * fps), int(end * fps) - 1)
    step = max(1, int(round(fps / max(0.25, sample_fps))))
    row_masks, col_masks = [], []
    for frame_no in range(first, last + 1, step):
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_no)
        ok, frame = cap.read()
        if not ok:
            continue
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        dark = gray < 18
        row_masks.append(np.mean(dark, axis=1) >= 0.985)
        col_masks.append(np.mean(dark, axis=0) >= 0.985)
        if len(row_masks) >= 12:
            break
    cap.release()
    if not row_masks:
        return 0, 0, width, height
    rows = np.mean(np.stack(row_masks), axis=0) >= 0.80
    cols = np.mean(np.stack(col_masks), axis=0) >= 0.80
    def border_run(mask, reverse=False):
        values = mask[::-1] if reverse else mask
        count = 0
        for value in values:
            if not value:
                break
            count += 1
        return count if 4 <= count <= int(len(mask) * 0.35) else 0
    top, bottom = border_run(rows), border_run(rows, True)
    left, right = border_run(cols), border_run(cols, True)
    left -= left % 2
    top -= top % 2
    right -= right % 2
    bottom -= bottom % 2
    crop_w, crop_h = width - left - right, height - top - bottom
    if crop_w < width * 0.50 or crop_h < height * 0.50:
        return 0, 0, width, height
    return left, top, crop_w - crop_w % 2, crop_h - crop_h % 2


def remap_plan_to_content(plan, original_width, original_height, crop_x, crop_y, crop_w, crop_h):
    """Translate normalized visual targets into coordinates of the cropped content."""
    adjusted = []
    for item in plan:
        mapped = dict(item)
        targets = []
        for target in item.get("targets", []):
            try:
                x, y, w, h = [float(v) for v in target["bbox"]]
            except (KeyError, TypeError, ValueError):
                continue
            x1 = max(0.0, x * original_width - crop_x)
            y1 = max(0.0, y * original_height - crop_y)
            x2 = min(float(crop_w), (x + w) * original_width - crop_x)
            y2 = min(float(crop_h), (y + h) * original_height - crop_y)
            if x2 <= x1 or y2 <= y1:
                continue
            mapped_target = dict(target)
            mapped_target["bbox"] = [x1 / crop_w, y1 / crop_h, (x2-x1) / crop_w, (y2-y1) / crop_h]
            targets.append(mapped_target)
        mapped["targets"] = targets
        adjusted.append(mapped)
    return adjusted


def local_crop_points(video, start, end, width, height, crop_w, crop_h, sample_fps, crop_x=0, crop_y=0):
    cap = cv2.VideoCapture(str(video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    first, last = int(start * fps), int(end * fps)
    step = max(1, int(round(fps / max(0.25, sample_fps))))
    cap.set(cv2.CAP_PROP_POS_FRAMES, first)
    points, last_x = [], width / 2
    frame_no = first
    while frame_no <= last:
        ok, frame = cap.read()
        if not ok:
            break
        if (frame_no - first) % step == 0:
            frame = frame[crop_y:crop_y + height, crop_x:crop_x + width]
            faces = cascade.detectMultiScale(
                cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY),
                scaleFactor=1.12, minNeighbors=5, minSize=(36, 36)
            ) if not cascade.empty() else []
            if len(faces):
                faces = sorted(faces, key=lambda b: b[2] * b[3], reverse=True)[:4]
                left = min(x - w * .35 for x, y, w, h in faces)
                right = max(x + w * 1.35 for x, y, w, h in faces)
                cx = (left + right) / 2 if right - left <= crop_w * .92 else faces[0][0] + faces[0][2] / 2
                last_x = cx
            else:
                cx = last_x
            points.append(((frame_no - first) / fps, cx - crop_w / 2, height / 2 - crop_h / 2))
        frame_no += 1
    cap.release()
    if not points:
        points = [(0.0, width / 2 - crop_w / 2, height / 2 - crop_h / 2)]
    xs, ys = smooth([p[1] for p in points]), smooth([p[2] for p in points])
    return [(points[i][0], xs[i], ys[i]) for i in range(len(points))]


def panel_crop(target, width, height, out_w, out_h):
    x, y, w, h = target["bbox"]
    cx, cy = (x + w / 2) * width, (y + h / 2) * height
    # Each stacked panel is 9:8 (1080x960); choose the largest crop that fits.
    ratio = out_w / out_h
    crop_w = min(width, height * ratio)
    crop_h = min(height, width / ratio)
    crop_w -= crop_w % 2
    crop_h -= crop_h % 2
    left = int(clamp(cx - crop_w / 2, 0, width - crop_w))
    top = int(clamp(cy - crop_h / 2, 0, height - crop_h))
    # Keep the crop centred on the detected subject while making the panel
    # geometry deterministic. The panel is always rendered edge-to-edge below.
    return left, top, int(crop_w), int(crop_h)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--start", type=float, default=0)
    parser.add_argument("--end", type=float, required=True)
    parser.add_argument("--sample-fps", type=float, default=1)
    parser.add_argument("--crf", type=int, default=20)
    parser.add_argument("--preset", default="veryfast")
    parser.add_argument("--plan")
    parser.add_argument("--clip-index", type=int, default=0)
    parser.add_argument("--captions")
    args = parser.parse_args()

    source, output = Path(args.input), Path(args.output)
    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        raise RuntimeError("Cannot open input video.")
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    duration = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) / fps
    cap.release()
    start, end = max(0, args.start), min(duration, args.end)
    if end <= start:
        raise ValueError("Invalid clip interval.")

    original_width, original_height = width, height
    crop_x, crop_y, content_w, content_h = detect_content_bounds(
        source, start, end, width, height, args.sample_fps
    )
    if (crop_x, crop_y, content_w, content_h) != (0, 0, original_width, original_height):
        print(
            f"[Reframe] Removed persistent black borders: left={crop_x}, top={crop_y}, "
            f"content={content_w}x{content_h}.", flush=True
        )
    width, height = content_w, content_h
    plan = remap_plan_to_content(
        load_plan(args.plan, args.clip_index),
        original_width, original_height, crop_x, crop_y, content_w, content_h
    )
    source_crop = f"crop={content_w}:{content_h}:{crop_x}:{crop_y}"
    split = any(item.get("layout") == "split" for item in plan)
    targets = []
    if split:
        # Collapse repeated frame detections by semantic role so the two panels
        # show two distinct story elements, not duplicate views of one subject.
        by_role = {}
        for item in plan:
            for target in item.get("targets", []):
                role = str(target.get("role", "visual")).lower()
                current = by_role.get(role)
                if current is None or target.get("priority", 1) > current.get("priority", 1):
                    by_role[role] = target
        targets = sorted(by_role.values(), key=lambda t: t.get("priority", 1), reverse=True)
        # Split only when two distinct targets are available.
        split = len(targets) >= 2

    if split:
        first, second = targets[0], targets[1]
        a = panel_crop(first, width, height, 1080, 960)
        b = panel_crop(second, width, height, 1080, 960)
        # Each source crop is independently resized to the exact panel canvas.
        # This deliberately fills every pixel of both panels (no fit/pad mode).
        filters = (
            f"[0:v]{source_crop},crop={a[2]}:{a[3]}:{a[0]}:{a[1]},"
            "scale=1080:960:flags=lanczos,setsar=1[top];"
            f"[0:v]{source_crop},crop={b[2]}:{b[3]}:{b[0]}:{b[1]},"
            "scale=1080:960:flags=lanczos,setsar=1[bottom];"
            "[top][bottom]vstack=inputs=2,scale=1080:1920:flags=lanczos,setsar=1"
        )
        vf = filters
        print("[Reframe] Adaptive stacked split: primary + secondary visual.", flush=True)
    else:
        crop_h = height - height % 2
        crop_w = int(crop_h * 9 / 16)
        crop_w -= crop_w % 2
        if width / height <= 9 / 16:
            vf = (
                f"{source_crop},scale=1080:1920:force_original_aspect_ratio=increase:"
                "flags=lanczos,crop=1080:1920,setsar=1"
            )
        else:
            points = ai_crop_points(plan, width, height, crop_w, crop_h)
            if not points:
                points = local_crop_points(
                    source, start, end, width, height, crop_w, crop_h, args.sample_fps,
                    crop_x=crop_x, crop_y=crop_y
                )
                print("[Reframe] Local multi-face tracking fallback.", flush=True)
            max_x, max_y = width - crop_w, height - crop_h
            xs = [(t, clamp(x, 0, max_x)) for t, x, y in points]
            ys = [(t, clamp(y, 0, max_y)) for t, x, y in points]
            x_expr, y_expr = expression(xs), expression(ys)
            vf = (
                f"{source_crop},crop={crop_w}:{crop_h}:x='{x_expr}':y='{y_expr}',"
                "scale=1080:1920:flags=lanczos,setsar=1"
            )
            print("[Reframe] AI-guided cinematic crop path.", flush=True)

    if args.captions:
        caption_path = Path(args.captions).resolve()
        if not caption_path.is_file():
            raise RuntimeError(f"Caption file not found: {caption_path}")
        # Smaller, readable lower-third captions with safe horizontal margins.
        escaped_caption_path = str(caption_path).replace("\\\\", "\\\\\\\\").replace(":", "\\\\:")
        caption_filter = (
            "subtitles=filename='" + escaped_caption_path +
            "':force_style='FontName=DejaVu Sans,FontSize=32,PrimaryColour=&H00FFFFFF,"
            "BorderStyle=1,Outline=2,OutlineColour=&H80000000,Shadow=0,"
            "Alignment=2,MarginV=220,MarginL=140,MarginR=140,WrapStyle=2,PlayResX=1080,PlayResY=1920'"
        )
        vf += "," + caption_filter
        print("[Captions] Burned in smaller lower-third captions.", flush=True)

    # Final full-bleed normalization. Every layout (single or split) is forced
    # onto the exact 1080x1920 canvas. Do not use pad/contain: that can introduce
    # black bars. The upstream single/split crop stages choose the composition;
    # this final exact-size scale guarantees the encoded frame itself is edge-to-edge.
    vf += ",scale=1080:1920:flags=lanczos,setsar=1"

    output.parent.mkdir(parents=True, exist_ok=True)
    filter_option = "-filter_complex" if split else "-vf"
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", f"{start:.3f}", "-i", str(source),
        "-t", f"{end-start:.3f}", filter_option, vf,
        "-c:v", "libx264", "-preset", args.preset, "-crf", str(args.crf),
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", str(output),
    ]
    subprocess.run(cmd, check=True)
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_format",
        "-of", "json", str(output)
    ], text=True)
    media = json.loads(probe)
    streams = media.get("streams", [])
    video_streams = [stream for stream in streams if stream.get("codec_type") == "video"]
    audio_streams = [stream for stream in streams if stream.get("codec_type") == "audio"]
    if not video_streams or (video_streams[0].get("width"), video_streams[0].get("height")) != (1080, 1920):
        raise RuntimeError("Output did not pass 1080x1920 validation.")
    source_probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=codec_type", "-of", "json", str(source)
    ], text=True)
    source_has_audio = bool(json.loads(source_probe).get("streams", []))
    if source_has_audio and not audio_streams:
        raise RuntimeError("Source has audio but the rendered clip has no audio stream.")
    actual_duration = float(media.get("format", {}).get("duration", 0))
    expected_duration = end - start
    if actual_duration <= 0 or abs(actual_duration - expected_duration) > max(1.25, expected_duration * 0.04):
        raise RuntimeError(
            f"Output duration mismatch: expected about {expected_duration:.2f}s, got {actual_duration:.2f}s."
        )
    if not output.exists() or output.stat().st_size < 50000:
        raise RuntimeError("Rendered clip is missing or unexpectedly small.")
    print(
        f"[Quality] {output.name}: 1080x1920, {actual_duration:.2f}s, "
        f"audio={'present' if audio_streams else 'none'}; validation passed.",
        flush=True,
    )


if __name__ == "__main__":
    main()
