#!/usr/bin/env python3
"""Local scene-aware 9:16 crop planner and FFmpeg renderer.

This privacy-first baseline uses multi-face detection and frame-difference
saliency. It does not upload frames, faces, audio, or transcripts. It keeps
multiple detected faces in one crop when feasible and smooths crop movement.
"""
import argparse
import json
import math
import subprocess
from pathlib import Path

import cv2


def clamp(value, low, high):
    return max(low, min(high, value))


def smooth(values, alpha=0.22):
    if not values:
        return []
    result = [values[0]]
    for value in values[1:]:
        result.append(result[-1] + alpha * (value - result[-1]))
    return result


def crop_expression(points):
    if len(points) == 1:
        return f"{points[0][1]:.2f}"
    terms = []
    for i in range(len(points) - 1):
        t0, x0 = points[i]
        t1, x1 = points[i + 1]
        span = max(0.001, t1 - t0)
        interp = f"({x0:.2f}+({x1-x0:.2f})*(t-{t0:.3f})/{span:.3f})"
        terms.append(f"if(lt(t,{t1:.3f}),{interp},")
    terms.append(f"{points[-1][1]:.2f}")
    return "".join(terms) + ")" * (len(points) - 1)


def analyse(video, start, end, sample_fps):
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open source video: {video}")
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames / fps
    start = max(0.0, start)
    end = min(duration, end if end is not None else duration)
    if end <= start:
        raise ValueError("Clip end must be after clip start.")

    # Portrait inputs are scaled to fill the canvas. Landscape inputs use a
    # full-height 9:16 crop whose horizontal position follows visual targets.
    portrait_source = width / height <= 9 / 16
    if portrait_source:
        crop_w, crop_h = width, height
        max_x = 0
    else:
        crop_h = height - (height % 2)
        crop_w = int(crop_h * 9 / 16)
        crop_w -= crop_w % 2
        max_x = max(0, width - crop_w)

    cascade = cv2.CascadeClassifier(
        cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    )
    if cascade.empty():
        raise RuntimeError("OpenCV Haar face detector failed to load.")

    first_frame = int(start * fps)
    last_frame = int(end * fps)
    step = max(1, int(round(fps / max(0.25, sample_fps))))
    cap.set(cv2.CAP_PROP_POS_FRAMES, first_frame)
    samples = []
    previous_gray = None
    frame_no = first_frame

    while frame_no <= last_frame:
        ok, frame = cap.read()
        if not ok:
            break
        if (frame_no - first_frame) % step == 0:
            timestamp = (frame_no - first_frame) / fps
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = cascade.detectMultiScale(
                gray, scaleFactor=1.12, minNeighbors=5, minSize=(36, 36)
            )
            face_boxes = [
                (float(x), float(y), float(w), float(h), float(w * h))
                for x, y, w, h in faces
            ]
            motion_x = None
            if previous_gray is not None:
                diff = cv2.absdiff(gray, previous_gray)
                _, mask = cv2.threshold(diff, 24, 255, cv2.THRESH_BINARY)
                mask = cv2.morphologyEx(
                    mask, cv2.MORPH_OPEN,
                    cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)),
                )
                moments = cv2.moments(mask)
                if moments["m00"] > width * height * 0.002:
                    motion_x = moments["m10"] / moments["m00"]
            previous_gray = gray
            samples.append((timestamp, face_boxes, motion_x))
        frame_no += 1
    cap.release()

    if portrait_source or max_x == 0:
        return width, height, crop_w, crop_h, [(0.0, 0.0)], end - start, portrait_source

    desired = []
    last_target = width / 2
    for timestamp, faces, motion_x in samples:
        if faces:
            # Include up to four prominent faces if their group fits in 9:16.
            faces.sort(key=lambda box: box[4], reverse=True)
            chosen = faces[:4]
            left = min(box[0] - box[2] * 0.35 for box in chosen)
            right = max(box[0] + box[2] * 1.35 for box in chosen)
            if right - left <= crop_w * 0.94:
                target_x = (left + right) / 2
            else:
                # Prefer the largest visible face rather than flickering
                # between people who cannot physically fit in a single crop.
                target_x = chosen[0][0] + chosen[0][2] / 2
            last_target = target_x
            if motion_x is not None:
                target_x = 0.88 * target_x + 0.12 * motion_x
        elif motion_x is not None:
            target_x = 0.78 * last_target + 0.22 * motion_x
        else:
            target_x = last_target
        x = clamp(target_x - crop_w / 2, 0, max_x)
        desired.append((timestamp, x))

    if not desired:
        desired = [(0.0, max_x / 2)]
    xs = smooth([point[1] for point in desired])
    points = [(desired[i][0], round(xs[i], 2)) for i in range(len(xs))]
    return width, height, crop_w, crop_h, points, end - start, portrait_source


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--end", type=float, default=None)
    parser.add_argument("--sample-fps", type=float, default=1.0)
    parser.add_argument("--crf", type=int, default=20)
    parser.add_argument("--preset", default="veryfast")
    args = parser.parse_args()

    source = Path(args.input)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    width, height, crop_w, crop_h, points, clip_duration, portrait = analyse(
        source, args.start, args.end, args.sample_fps
    )

    if portrait:
        vf = (
            "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,"
            "crop=1080:1920,setsar=1"
        )
    else:
        x_expr = crop_expression(points)
        vf = (
            f"crop={crop_w}:{crop_h}:x='{x_expr}':y=0,"
            "scale=1080:1920:flags=lanczos,setsar=1"
        )

    command = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", f"{args.start:.3f}",
    ]
    if args.end is not None:
        command += ["-to", f"{args.end:.3f}"]
    command += [
        "-i", str(source), "-vf", vf,
        "-c:v", "libx264", "-preset", args.preset, "-crf", str(args.crf),
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", str(output),
    ]
    subprocess.run(command, check=True)

    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "json", str(output),
    ], text=True)
    streams = json.loads(probe).get("streams", [])
    if not streams or (streams[0].get("width"), streams[0].get("height")) != (1080, 1920):
        raise RuntimeError(f"Output failed 1080x1920 validation: {streams}")
    print(
        f"[smart-reframe] {output.name}: {len(points)} crop keyframes; "
        f"1080x1920; blurred background disabled; {clip_duration:.1f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
