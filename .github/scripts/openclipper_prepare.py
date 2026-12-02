#!/usr/bin/env python3
"""Convert OpenClipper native analysis into the existing 9:16 renderer's plans."""
import argparse
import json
import subprocess
from pathlib import Path


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def box_of(item):
    value = item.get("box") or item.get("bbox")
    if not isinstance(value, dict):
        return None
    try:
        x, y = float(value["x"]), float(value["y"])
        w, h = float(value["width"]), float(value["height"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (0 <= x < 1 and 0 <= y < 1 and 0 < w <= 1 and 0 < h <= 1):
        return None
    return [x, y, w, h]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    parser.add_argument("--analysis", required=True)
    parser.add_argument("--highlights", required=True)
    parser.add_argument("--cropped-source", required=True)
    parser.add_argument("--plans", required=True)
    args = parser.parse_args()

    analysis = json.loads(Path(args.analysis).read_text(encoding="utf-8"))
    highlights = json.loads(Path(args.highlights).read_text(encoding="utf-8"))
    summary = analysis["summary"]
    width, height = int(summary["frameWidth"]), int(summary["frameHeight"])
    content = summary.get("contentRect") or {"x": 0, "y": 0, "width": 1, "height": 1}
    cx, cy = float(content["x"]), float(content["y"])
    cw, ch = float(content["width"]), float(content["height"])
    if cw <= 0 or ch <= 0:
        raise SystemExit("OpenClipper returned an invalid active-picture rectangle.")

    # Remove stable embedded letterbox/pillarbox bands before reframing.
    crop_x = int(round(cx * width))
    crop_y = int(round(cy * height))
    crop_w = int(round(cw * width))
    crop_h = int(round(ch * height))
    crop_x += crop_x % 2
    crop_y += crop_y % 2
    crop_w -= crop_w % 2
    crop_h -= crop_h % 2
    crop_x = clamp(crop_x, 0, width - 2)
    crop_y = clamp(crop_y, 0, height - 2)
    crop_w = clamp(crop_w, 2, width - crop_x)
    crop_h = clamp(crop_h, 2, height - crop_y)

    source = Path(args.source)
    cropped = Path(args.cropped_source)
    cropped.parent.mkdir(parents=True, exist_ok=True)
    if crop_w == width and crop_h == height and crop_x == 0 and crop_y == 0:
        cropped.write_bytes(source.read_bytes())
    else:
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(source), "-vf",
            f"crop={crop_w}:{crop_h}:{crop_x}:{crop_y},setsar=1",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
            "-c:a", "copy", "-movflags", "+faststart", str(cropped)
        ], check=True)

    samples = analysis.get("subjectSamples") or []
    scene_cuts = summary.get("sceneCutTimestamps") or []
    plans = {}
    selected = highlights.get("selection", {}).get("selected", [])
    for clip_index, clip in enumerate(selected):
        start, end = float(clip["start_time"]), float(clip["end_time"])
        clip_samples = [s for s in samples if start <= float(s.get("time", -1)) <= end]
        frame_candidates = []
        pair_frames = 0
        for sample in clip_samples:
            t = float(sample["time"]) - start
            candidates = []
            for face in sample.get("autoflipFaces") or []:
                b = box_of(face)
                if b:
                    candidates.append({
                        "role": "primary", "bbox": b, "priority": 5,
                        "kind": "face", "track": face.get("trackId")
                    })
            for det in sample.get("detections") or []:
                b = box_of(det)
                if not b:
                    continue
                label = str(det.get("label", "object")).lower()
                score = float(det.get("score", 0.0) or 0.0)
                if label == "person":
                    priority, kind = 5, "person"
                elif label in {"tv", "laptop", "monitor", "cell phone"}:
                    priority, kind = 4, "screen"
                else:
                    priority, kind = 2, "object"
                if score < 0.18:
                    continue
                candidates.append({
                    "role": "primary" if kind == "person" else "secondary",
                    "bbox": b, "priority": priority, "kind": kind,
                    "track": det.get("trackId"), "label": label
                })
            # Prefer face/person evidence and then the most salient second region.
            candidates.sort(key=lambda x: (x["priority"], x.get("score", 0)), reverse=True)
            unique = []
            seen = set()
            for item in candidates:
                token = (item["kind"], item.get("track"), tuple(round(v, 3) for v in item["bbox"]))
                if token in seen:
                    continue
                seen.add(token)
                unique.append(item)
            primary = next((x for x in unique if x["kind"] in {"face", "person"}), unique[0] if unique else None)
            secondary = next((
                x for x in unique
                if primary is not None and x is not primary
                and (
                    (primary.get("track") is not None and x.get("track") is not None and x["track"] != primary["track"])
                    or x["kind"] == "screen"
                )
            ), None)
            if primary and secondary:
                pair_frames += 1
            frame_candidates.append((t, primary, secondary, unique))

        split = bool(frame_candidates) and pair_frames >= max(3, int(len(frame_candidates) * 0.25))
        clip_plan = []
        for t, primary, secondary, unique in frame_candidates:
            targets = []
            if split and primary and secondary:
                targets = [
                    {"role": "primary", "bbox": primary["bbox"], "priority": primary["priority"]},
                    {"role": "secondary", "bbox": secondary["bbox"], "priority": secondary["priority"]},
                ]
            else:
                for item in unique[:3]:
                    targets.append({
                        "role": item["role"], "bbox": item["bbox"],
                        "priority": item["priority"]
                    })
            if targets:
                # Convert full-source normalized coordinates into the active image rectangle.
                for target in targets:
                    x, y, w, h = target["bbox"]
                    target["bbox"] = [
                        clamp((x - cx) / cw, 0, 1),
                        clamp((y - cy) / ch, 0, 1),
                        clamp(w / cw, 0.001, 1),
                        clamp(h / ch, 0.001, 1),
                    ]
                clip_plan.append({
                    "timestamp": round(t, 3),
                    "layout": "split" if split else "single",
                    "targets": targets
                })
        plans[str(clip_index)] = clip_plan

    Path(args.plans).parent.mkdir(parents=True, exist_ok=True)
    Path(args.plans).write_text(json.dumps(plans, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[OpenClipper adapter] Active image {crop_w}x{crop_h}; "
        f"{len(selected)} clip plans; split layouts in "
        f"{sum(any(p.get('layout') == 'split' for p in v) for v in plans.values())} clips."
    )


if __name__ == "__main__":
    main()
