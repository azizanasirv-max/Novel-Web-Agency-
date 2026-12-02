#!/usr/bin/env python3
"""Prepare clip-local sources and framing plans from OpenClipper native analysis."""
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


def iou(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    left, top = max(ax, bx), max(ay, by)
    right, bottom = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    inter = max(0.0, right-left) * max(0.0, bottom-top)
    union = aw*ah + bw*bh - inter
    return inter / union if union > 0 else 0.0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    parser.add_argument("--analysis-dir", required=True)
    parser.add_argument("--highlights", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--plans", required=True)
    args = parser.parse_args()

    source = Path(args.source).resolve()
    analysis_dir = Path(args.analysis_dir)
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    highlights = json.loads(Path(args.highlights).read_text(encoding="utf-8"))
    selected = highlights.get("selection", {}).get("selected", [])
    plans = {}

    for index, clip in enumerate(selected):
        analysis_path = analysis_dir / f"analysis_{index:02d}.json"
        if not analysis_path.is_file():
            raise SystemExit(f"Missing native analysis for clip {index+1}: {analysis_path}")
        analysis = json.loads(analysis_path.read_text(encoding="utf-8"))
        summary = analysis["summary"]
        width, height = int(summary["frameWidth"]), int(summary["frameHeight"])
        rect = summary.get("contentRect") or {"x": 0, "y": 0, "width": 1, "height": 1}
        cx, cy = float(rect["x"]), float(rect["y"])
        cw, ch = float(rect["width"]), float(rect["height"])
        if not (0 <= cx < 1 and 0 <= cy < 1 and 0 < cw <= 1 and 0 < ch <= 1):
            raise SystemExit(f"OpenClipper returned invalid active-image bounds for clip {index+1}.")

        x, y = int(round(cx * width)), int(round(cy * height))
        w, h = int(round(cw * width)), int(round(ch * height))
        x += x % 2
        y += y % 2
        w -= w % 2
        h -= h % 2
        x, y = clamp(x, 0, width-2), clamp(y, 0, height-2)
        w, h = clamp(w, 2, width-x), clamp(h, 2, height-y)

        clip_source = output_dir / f"source_{index+1:02d}.mp4"
        start, end = float(clip["start_time"]), float(clip["end_time"])
        duration = end - start
        vf = f"crop={w}:{h}:{x}:{y},setsar=1"
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-ss", f"{start:.3f}", "-i", str(source), "-t", f"{duration:.3f}",
            "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
            "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(clip_source)
        ], check=True)

        samples = analysis.get("subjectSamples") or []
        frame_rows = []
        paired = 0
        for sample in samples:
            t = float(sample.get("time", 0))
            candidates = []
            for face in sample.get("autoflipFaces") or []:
                b = box_of(face)
                if b:
                    candidates.append({
                        "bbox": b, "role": "primary", "priority": 5,
                        "kind": "face", "track": face.get("trackId"),
                        "score": float(face.get("score", 0.0) or 0.0)
                    })
            for det in sample.get("detections") or []:
                b = box_of(det)
                if not b:
                    continue
                label = str(det.get("label", "object")).lower()
                score = float(det.get("score", 0.0) or 0.0)
                if score < 0.18:
                    continue
                if label == "person":
                    kind, priority = "person", 5
                elif label in {"tv", "laptop", "monitor", "cell phone"}:
                    kind, priority = "screen", 4
                else:
                    kind, priority = "object", 2
                candidates.append({
                    "bbox": b, "role": "primary" if kind == "person" else "secondary",
                    "priority": priority, "kind": kind,
                    "track": det.get("trackId"), "score": score
                })

            # Remove duplicate face/person boxes for the same visible subject.
            candidates.sort(key=lambda item: (item["priority"], item["score"]), reverse=True)
            unique = []
            for candidate in candidates:
                if any(iou(candidate["bbox"], prior["bbox"]) >= 0.55 for prior in unique):
                    continue
                unique.append(candidate)

            primary = next((c for c in unique if c["kind"] in {"face", "person"}), None)
            if primary is None and unique:
                primary = unique[0]
            secondary = None
            if primary:
                secondary = next((
                    c for c in unique if c is not primary and (
                        c["kind"] == "screen" or
                        (c["kind"] in {"face", "person"} and
                         c.get("track") is not None and
                         primary.get("track") is not None and
                         c["track"] != primary["track"])
                    )
                ), None)
            if primary and secondary:
                paired += 1
            frame_rows.append((t, primary, secondary))

        split = bool(frame_rows) and paired >= max(3, int(len(frame_rows) * 0.25))
        clip_plan = []
        for t, primary, secondary in frame_rows:
            if not primary:
                continue
            chosen = [primary, secondary] if split and secondary else [primary]
            targets = []
            for item in chosen:
                bx, by, bw, bh = item["bbox"]
                targets.append({
                    "role": "primary" if len(targets) == 0 else "secondary",
                    "bbox": [
                        clamp((bx-cx)/cw, 0, 1),
                        clamp((by-cy)/ch, 0, 1),
                        clamp(bw/cw, 0.001, 1),
                        clamp(bh/ch, 0.001, 1)
                    ],
                    "priority": item["priority"]
                })
            clip_plan.append({
                "timestamp": round(t, 3),
                "layout": "split" if split and len(targets) == 2 else "single",
                "targets": targets
            })
        plans[str(index)] = clip_plan
        print(
            f"[OpenClipper] clip {index+1}: {len(samples)} native samples, "
            f"active picture {w}x{h}, {'split' if split else 'single'} layout, "
            f"source={clip_source.name}",
            flush=True
        )

    Path(args.plans).parent.mkdir(parents=True, exist_ok=True)
    Path(args.plans).write_text(json.dumps(plans, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
