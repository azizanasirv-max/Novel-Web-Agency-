#!/usr/bin/env python3
"""Standalone FFmpeg frame extraction + NVIDIA-hosted Kimi image-input probe.

This is intentionally isolated from the existing transcript selector/workflow.
"""
import argparse
import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
DEFAULT_MODEL = "moonshotai/kimi-k3.1-pro"


def run(command):
    result = subprocess.run(command, check=True, capture_output=True, text=True)
    return result.stdout.strip()


def probe_duration(video):
    raw = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
               "-of", "default=noprint_wrappers=1:nokey=1", str(video)])
    duration = float(raw)
    if duration <= 0:
        raise ValueError("Input video has invalid duration")
    return duration


def extract_frames(video, output_dir, interval, max_frames):
    duration = probe_duration(video)
    output_dir.mkdir(parents=True, exist_ok=True)
    # Sample at the interval midpoint, then continue at the same cadence.
    timestamps = []
    t = min(interval / 2.0, max(duration / 2.0, 0.05))
    safe_end = max(0.0, duration - max(0.25, interval * 0.1))
    while t < safe_end and len(timestamps) < max_frames:
        timestamps.append(round(t, 3))
        t += interval
    if not timestamps:
        timestamps = [round(duration / 2.0, 3)]

    frames = []
    for index, timestamp in enumerate(timestamps, 1):
        target = output_dir / ("frame_{:03d}_{:010.3f}s.jpg".format(index, timestamp))
        run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", str(timestamp),
             "-i", str(video), "-frames:v", "1", "-vf",
             "scale=min(1280\\,iw):-2", "-q:v", "4", "-y", str(target)])
        if not target.is_file() or target.stat().st_size == 0:
            raise RuntimeError("FFmpeg did not produce frame at {:.3f}s".format(timestamp))
        frames.append({"index": index, "timestamp_seconds": timestamp,
                       "file": target.name, "bytes": target.stat().st_size})
    manifest = {"source_video": video.name, "duration_seconds": round(duration, 3),
                "sampling_interval_seconds": interval, "frame_count": len(frames),
                "frames": frames}
    return manifest


def ask_kimi(manifest, frame_dir, model, api_key):
    content = [{"type": "text", "text":
        "Inspect these timestamped frames from one video. For each frame, describe only "
        "what is visibly supported. Then summarize the visual changes across the sampled "
        "timestamps. Do not infer unseen action between frames. Return JSON with keys "
        "frame_observations (array of timestamp_seconds and observation) and "
        "sequence_summary. The source timestamps are included in each text label."}]
    for frame in manifest["frames"]:
        path = frame_dir / frame["file"]
        encoded = base64.b64encode(path.read_bytes()).decode("ascii")
        content.append({"type": "text", "text":
                        "SOURCE TIMESTAMP: {:.3f} seconds".format(frame["timestamp_seconds"])})
        content.append({"type": "image_url", "image_url":
                        {"url": "data:image/jpeg;base64," + encoded}})
    payload = {"model": model,
               "messages": [{"role": "user", "content": content}],
               "temperature": 0.1, "max_tokens": 1200,
               "response_format": {"type": "json_object"}}
    request = urllib.request.Request(API_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json"})
    retryable = {429, 500, 502, 503, 504}
    for attempt in range(1, 5):
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                raw = response.read().decode("utf-8")
                result = json.loads(raw)
            break
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            if exc.code not in retryable or attempt == 4:
                raise RuntimeError("Kimi image request rejected: HTTP {}: {}".format(exc.code, detail))
            delay = min(45, 5 * (2 ** (attempt - 1)))
            print("[KIMI] HTTP {}; retry {}/4 in {}s".format(exc.code, attempt + 1, delay), flush=True)
            time.sleep(delay)
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == 4:
                raise RuntimeError("Kimi image request transport failure after 4 attempts: {}".format(exc))
            delay = min(45, 5 * (2 ** (attempt - 1)))
            print("[KIMI] Transport error; retry {}/4 in {}s".format(attempt + 1, delay), flush=True)
            time.sleep(delay)
    choices = result.get("choices") or []
    if not choices or not choices[0].get("message", {}).get("content"):
        raise RuntimeError("Kimi returned no assistant content: " + json.dumps(result)[:1500])
    message = choices[0]["message"]["content"]
    try:
        parsed = json.loads(message)
    except (TypeError, json.JSONDecodeError):
        parsed = {"raw_model_response": message}
    return {"provider": "NVIDIA NIM", "model": model,
            "request_modality": "timestamped JPEG frames (base64 data URLs)",
            "source_duration_seconds": manifest["duration_seconds"],
            "frame_count": manifest["frame_count"],
            "analysis": parsed, "usage": result.get("usage", {})}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--output", default=Path("frame-probe-output"), type=Path)
    parser.add_argument("--interval", type=float, default=2.0)
    parser.add_argument("--max-frames", type=int, default=6)
    parser.add_argument("--model", default=os.environ.get("NVIDIA_MODEL", DEFAULT_MODEL))
    parser.add_argument("--extract-only", action="store_true")
    args = parser.parse_args()
    if not args.video.is_file():
        raise SystemExit("Input video does not exist: " + str(args.video))
    if args.interval <= 0 or not 1 <= args.max_frames <= 12:
        raise SystemExit("interval must be > 0 and max-frames must be between 1 and 12")
    args.output.mkdir(parents=True, exist_ok=True)
    frames_dir = args.output / "frames"
    manifest = extract_frames(args.video, frames_dir, args.interval, args.max_frames)
    (args.output / "frame-manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8")
    print("[FRAME] Extracted {} frames from {:.3f}s source".format(
        manifest["frame_count"], manifest["duration_seconds"]), flush=True)
    for frame in manifest["frames"]:
        print("[FRAME] {:.3f}s -> {}".format(frame["timestamp_seconds"], frame["file"]),
              flush=True)
    if args.extract_only:
        return
    key = os.environ.get("NVIDIA_API_KEY", "")
    if not key:
        raise SystemExit("Missing NVIDIA_API_KEY")
    result = ask_kimi(manifest, frames_dir, args.model, key)
    destination = args.output / "kimi-frame-analysis.json"
    destination.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print("[KIMI] Image-frame request accepted; response saved to " + str(destination), flush=True)
    print("[KIMI] Model: " + args.model, flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("[ERROR] " + str(exc), file=sys.stderr)
        raise
