#!/usr/bin/env python3
"""Scene-aware 9:16 reframing for OpenShorts.

Uses lightweight local CV (multi-face detection + motion saliency) to build a
smoothed horizontal crop path. No source frames, faces, or audio are uploaded.
FFmpeg performs the final H.264 encode; no blurred background is generated.
"""
import argparse
import json
import math
import subprocess
from pathlib import Path

import cv2


def clamp(value, low, high):
    return max(low, min(high, value))


def detect_centres(frame, cascade):
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    faces = cascade.detectMultiScale(
        gray, scaleFactor=1.12, minNeighbors=5, minSize=(36, 36)
    )
    return [
        (float(x + w / 2), float(y + h / 2), float(w * h))
        for x, y, w, h in faces
    ]


def smooth(values, alpha=0.28):
    if not values:
        return []
    out = [values[0]]
    for value in values[1:]:
        out.append(out[-1] + alpha * (value - out[-1]))
    return out


def ffmpeg_expr(points, crop_width, max_x):
    """Piecewise-linear crop x expression, with time in seconds."""
    if not points:
        return str(max_x / 2)
    terms = []
    for i in range(len(points) - 1):
        t0, x0 = points[i]
        t1, x1 = points[i + 1]
        span = max(0.001, t1 - t0)
        value = f"({x0:.2f}+({x1-x0:.2f})*(t-{t0:.3f})/{span:.3f})"
        terms.append(f"if(lt(t,{t1:.3f}),{value},")
    terms.append(f"{points[-1][1]:.2f}")
    return "".join(terms) + ")" * (len(points) - 1)


def analyse_crop_path(video, sample_fps=1.0):
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {video}")
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    duration = cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps
    target_ratio = 9.0 / 16.0

    if width / height <= target_ratio:
        # Portrait or narrow source: scale-to-fill; no blur bars.
        crop_width = width
        crop_height = int(width / target_ratio)
        if crop_height > height:
            crop_height = height
            crop_width = int(height * target_ratio)
    else:
        crop_height = height
        crop_width = int(height * target_ratio)

    crop_width -= crop_width % 2
    crop_height -= crop_height % 2
    max_x = max(0, width - crop_width)
    cascade = cv2.CascadeClassifier(
        cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    )
    if cascade.empty():
        raise RuntimeError("OpenCV face detector could not be loaded.")

    step = max(1, int(round(fps / sample_fps)))
    samples = []
    previous_gray = None
    frame_index = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if frame_index % step == 0:
            timestamp = frame_index / fps
            faces = detect_centres(frame, cascade)
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            motion_x = None
            if previous_gray is not None:
                diff = cv2.absdiff(gray, previous_gray)
                _, mask = cv2.threshold(diff, 24, 255, cv2.THRESH_BINARY)
                mask = cv2.morphologyEx(
                    mask, cv2.MORPH_OPEN,
                    cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
                )
                moments = cv2.moments(mask)
                if moments["m00"] > width * height * 0.002:
                    motion_x = moments["m10"] / moments["m00"]
            previous_gray = gray
            samples.append((timestamp, faces, motion_x))
        frame_index += 1
    cap.release()

    if not samples:
        return width, height, crop_width, crop_height, [(0.0, max_x / 2)], duration

    desired = []
    last_face_x = width / 2
    for timestamp, faces, motion_x in samples:
        # Keep multiple people together when their combined span fits.
        if faces:
            faces.sort(key=lambda f: f[2], reverse=True)
            chosen = faces[:4]
            left = min(f[0] - math.sqrt(f[2]) * 0.55 for f in chosen)
            right = max(f[0] + math.sqrt(f[2]) * 0.55 for f in chosen)
            if right - left <= crop_width * 0.92:
                face_x = (left + right) / 2
            else:
                # If people are too far apart, prioritize the most prominent
                # face rather than rapidly jumping between distant faces.
                face_x = chosen[0][0]
            last_face_x = face_x
            # Motion can pull the crop toward a relevant action, but cannot
            # override a clearly visible group of people.
            centre = face_x if motion_x is None else 0.82 * face_x + 0.18 * motion_x
        elif motion_x is not None:
            centre = 0.72 * last_face_x + 0.28 * motion_x
        else:
            centre = last_face_x
        x = clamp(centre - crop_width / 2, 0, max_x)
        desired.append((timestamp, x))

    # Smooth sampled crop positions and cap abrupt movement.
    xs = smooth([p[1] for p in desired], alpha=0.22)
    points = [(desired[i][0], round(xs[i], 2)) for i in range(len(xs))]
    return width, height, crop_width, crop_height, points, duration


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--crf", type=int, default=20)
    parser.add_argument("--preset", default="veryfast")
    args = parser.parse_args()

    source = Path(args.input)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    width, height, crop_w, crop_h, points, duration = analyse_crop_path(source)
    max_x = max(0, width - crop_w)
    x_expr = ffmpeg_expr(points, crop_w, max_x)

    # Scale portrait/narrow inputs to fill before cropping. Landscape inputs
    # use a full-height 9:16 crop that follows the detected composition.
    if width / height <= 9 / 16:
        vf = f"scale=-2:1920:flags=lanczos,crop=1080:1920"
    else:
        vf = (
            f"crop={crop_w}:{crop_h}:x='{x_expr}':y=0,"
            "scale=1080:1920:flags=lanczos,setsar=1"
        )

    command = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(source), "-vf", vf,
        "-c:v", "libx264", "-preset", args.preset, "-crf", str(args.crf),
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", str(output),
    ]
    subprocess.run(command, check=True)
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "json", str(output)
    ], text=True)
    stream = json.loads(probe)["streams"][0]
    if (stream.get("width"), stream.get("height")) != (1080, 1920):
        raise RuntimeError(f"Expected 1080x1920 output, got {stream}")
    print(
        f"[smart-reframe] {source.name}: {len(points)} crop keyframes; "
        f"1080x1920; no blurred background; duration={duration:.1f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
