#!/usr/bin/env python3
"""Batched OpenRouter visual analysis with caching and local fallback."""
import base64, hashlib, json, os
from pathlib import Path
import cv2, requests

MODEL = "google/gemma-4-26b-a4b-it:free"

def file_hash(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1048576), b""):
            h.update(chunk)
    return h.hexdigest()

def analyse(video, clips, cache_path):
    signature = [[round(c["start_time"], 2), round(c["end_time"], 2)] for c in clips]
    digest = file_hash(video)
    cache_path = Path(cache_path)
    if cache_path.exists():
        try:
            cache = json.loads(cache_path.read_text())
            if cache.get("sha256") == digest and cache.get("clips") == signature:
                print("[Vision] Reusing cached plan.", flush=True)
                return cache.get("plans", {})
        except Exception:
            pass
    key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not key:
        print("[Vision] API key missing; using local CV.", flush=True)
        return {}
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        return {}
    frames = []
    for ci, clip in enumerate(clips):
        start, end = float(clip["start_time"]), float(clip["end_time"])
        for fi, fraction in enumerate((0.30, 0.72)):
            timestamp = start + (end - start) * fraction
            cap.set(cv2.CAP_PROP_POS_MSEC, timestamp * 1000)
            ok, frame = cap.read()
            if not ok:
                continue
            h, w = frame.shape[:2]
            scale = min(1.0, 768.0 / max(w, h))
            if scale < 1:
                frame = cv2.resize(frame, (int(w * scale), int(h * scale)))
            ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 70])
            if ok:
                frames.append({
                    "id": "c" + str(ci) + "_f" + str(fi), "clip": ci,
                    "time": round(timestamp - start, 3),
                    "url": "data:image/jpeg;base64," + base64.b64encode(encoded).decode("ascii"),
                })
            if len(frames) >= 20:
                break
        if len(frames) >= 20:
            break
    cap.release()
    if not frames:
        return {}
    parts = [{
        "type": "text",
        "text": (
            "Plan vertical 9:16 composition for sampled video frames. Do not identify "
            "people. Detect story-critical regions: speaker, game screen, slide, object, "
            "demonstration, action. For each frame return its id, layout single or split, "
            "and up to 3 targets. Each target has role, normalized bbox [x,y,w,h] from "
            "0 to 1, and priority 1 to 5. Use split only when two important regions cannot "
            "fit in one 9:16 crop; then return two targets, roles primary and secondary. "
            "Output only JSON with keys frames, id, layout and targets."
        )
    }]
    for frame in frames:
        parts.append({"type": "text", "text": "FRAME " + frame["id"]})
        parts.append({"type": "image_url", "image_url": {"url": frame["url"], "detail": "low"}})
    model = os.getenv("OPENROUTER_VISION_MODEL", MODEL).strip()
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": parts}],
        "temperature": 0.1, "max_tokens": 4000,
        "response_format": {"type": "json_object"},
    }
    headers = {
        "Authorization": "Bearer " + key, "Content-Type": "application/json",
        "HTTP-Referer": "https://github.com/azizanasirv-max/Novel-Web-Agency-",
        "X-Title": "OpenShorts",
    }
    print("[Vision] One request for " + str(len(frames)) + " sampled frames; no audio.", flush=True)
    try:
        response = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers=headers, json=payload, timeout=(20, 180)
        )
        if response.status_code == 429:
            print("[Vision] Free quota exhausted; local CV fallback.", flush=True)
            return {}
        response.raise_for_status()
        data = response.json()
        raw = data["choices"][0]["message"]["content"]
        if isinstance(raw, list):
            raw = "".join(part.get("text", "") for part in raw if isinstance(part, dict))
        raw = str(raw).strip()
        tick = chr(96)
        raw = raw.removeprefix(tick * 3 + "json").removeprefix(tick * 3).removesuffix(tick * 3).strip()
        parsed = json.loads(raw)
        frame_map = {f["id"]: f for f in frames}
        plans = {}
        for result in parsed.get("frames", []):
            frame = frame_map.get(str(result.get("id", "")))
            if not frame:
                continue
            targets = []
            for target in result.get("targets", [])[:3]:
                bbox = target.get("bbox", [])
                if not isinstance(bbox, list) or len(bbox) != 4:
                    continue
                try:
                    x, y, w, h = [float(v) for v in bbox]
                    priority = max(1, min(5, int(target.get("priority", 3))))
                except (ValueError, TypeError):
                    continue
                if not (0 <= x <= 1 and 0 <= y <= 1 and 0 < w <= 1 and 0 < h <= 1):
                    continue
                targets.append({
                    "role": str(target.get("role", "visual"))[:32],
                    "bbox": [x, y, w, h], "priority": priority,
                })
            if targets:
                plans.setdefault(str(frame["clip"]), []).append({
                    "timestamp": frame["time"],
                    "layout": "split" if result.get("layout") == "split" else "single",
                    "targets": targets,
                })
        cache = {
            "sha256": digest, "clips": signature, "model": model,
            "frames_sampled": len(frames), "plans": plans,
        }
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps(cache, indent=2), encoding="utf-8")
        print("[Vision] Cached plans for " + str(len(plans)) + " clips.", flush=True)
        return plans
    except Exception as exc:
        print("[Vision] API error " + type(exc).__name__ + "; local CV fallback.", flush=True)
        return {}

if __name__ == "__main__":
    raise SystemExit("Import analyse() from run_ai_clipper.py.")
