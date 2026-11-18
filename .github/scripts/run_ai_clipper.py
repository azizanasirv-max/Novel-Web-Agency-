#!/usr/bin/env python3
"""AI YouTube Shorts Generator runner with separate Groq and Gemini roles.

Whisper transcribes speech, Gemini analyzes sampled video frames, and Groq
GPT-OSS ranks coherent highlights using both transcript and visual context.
The upstream generator's OpenCV face-aware cropper renders selected clips.
"""
import argparse
import json
import os
import sys
import time
import subprocess
from pathlib import Path

def fail(message):
    raise SystemExit(message)

def analyze_frames(video_path, output_path):
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        fail("GEMINI_API_KEY is missing. Gemini visual analysis is required.")
    try:
        import cv2
        from google import genai
        from google.genai import types
    except ImportError as exc:
        fail(f"Gemini/OpenCV dependencies are missing: {exc}")

    model = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
    interval = float(os.getenv("VISUAL_SAMPLE_INTERVAL", "6"))
    max_frames = int(os.getenv("VISUAL_MAX_FRAMES", "120"))
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        fail(f"Could not open source video for visual analysis: {video_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = total / fps if total else 0.0
    timestamps = []
    t = 0.0
    while t < duration and len(timestamps) < max_frames:
        timestamps.append(t)
        t += interval
    if not timestamps:
        timestamps = [0.0]
    frames = []
    for ts in timestamps:
        cap.set(cv2.CAP_PROP_POS_MSEC, ts * 1000)
        ok, frame = cap.read()
        if not ok:
            continue
        h, w = frame.shape[:2]
        scale = min(960 / max(w, h), 1.0)
        if scale < 1:
            frame = cv2.resize(frame, (int(w * scale), int(h * scale)))
        ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
        if ok:
            frames.append((ts, encoded.tobytes()))
    cap.release()
    if not frames:
        fail("No video frames could be extracted for Gemini analysis.")

    client = genai.Client(api_key=api_key)
    observations = []
    batch_size = 8
    for offset in range(0, len(frames), batch_size):
        batch = frames[offset:offset + batch_size]
        prompt = (
            "You are analyzing sequential sampled frames from a source video. "
            "For EACH image, in the exact order provided, return one observation. "
            "The accompanying timestamp list maps image 1..N to seconds. "
            "Describe the visible scene and whether a speaking person/presenter is visible. "
            "If a primary speaker is visible, estimate the center of their face/upper body "
            "as normalized x,y coordinates from 0.0 to 1.0; otherwise use null. "
            "Identify shot type (close_up, medium, wide, screen_share, b_roll, graphic, other), "
            "visual_interest from 1 to 5, and whether this appears to be a scene/shot change. "
            "Do not infer speech content from the image. Return JSON only in this schema: "
            '{"frames":[{"index":1,"scene":"...","speaker_visible":true,'
            '"speaker_x":0.5,"speaker_y":0.4,"shot_type":"medium",'
            '"visual_interest":4,"scene_change":false}]}. '
            "Timestamps for this batch: " +
            json.dumps([round(ts, 2) for ts, _ in batch])
        )
        contents = [prompt]
        for _, image_bytes in batch:
            contents.append(types.Part.from_bytes(data=image_bytes, mime_type="image/jpeg"))
        last_error = None
        for attempt in range(3):
            try:
                response = client.models.generate_content(
                    model=model,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        temperature=0.1,
                        response_mime_type="application/json",
                        max_output_tokens=4096,
                    ),
                )
                payload = json.loads(response.text or "{}")
                rows = payload.get("frames", [])
                for i, (ts, _) in enumerate(batch):
                    row = rows[i] if i < len(rows) and isinstance(rows[i], dict) else {}
                    x = row.get("speaker_x")
                    y = row.get("speaker_y")
                    try:
                        x = max(0.0, min(1.0, float(x))) if x is not None else None
                        y = max(0.0, min(1.0, float(y))) if y is not None else None
                    except (TypeError, ValueError):
                        x, y = None, None
                    observations.append({
                        "timestamp": round(ts, 2),
                        "scene": str(row.get("scene", "Unclassified frame"))[:400],
                        "speaker_visible": bool(row.get("speaker_visible", False)),
                        "speaker_x": x,
                        "speaker_y": y,
                        "shot_type": str(row.get("shot_type", "other"))[:40],
                        "visual_interest": max(1, min(5, int(row.get("visual_interest", 3) or 3))),
                        "scene_change": bool(row.get("scene_change", False)),
                    })
                print(f"[Gemini vision] analyzed frames {offset + 1}-{offset + len(batch)} of {len(frames)}", flush=True)
                break
            except Exception as exc:
                last_error = exc
                if attempt < 2:
                    time.sleep(2 ** attempt)
        else:
            fail(f"Gemini visual analysis failed for frame batch {offset // batch_size + 1}: {last_error}")

    result = {"model": model, "sample_interval_seconds": interval, "frames_analyzed": len(observations), "frames": observations}
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    Path(output_path).write_text(json.dumps(result, indent=2), encoding="utf-8")
    return observations

def groq_llm(prompt):
    api_key = (os.getenv("GROQ_API_KEY") or os.getenv("GROK_API_KEY") or "").strip()
    if not api_key:
        fail("Groq API key is missing. Add GROQ_API_KEY or GROK_API_KEY in GitHub Secrets.")
    from openai import OpenAI
    client = OpenAI(api_key=api_key, base_url="https://api.groq.com/openai/v1", timeout=180)
    response = client.chat.completions.create(
        model=os.getenv("GROQ_MODEL", "openai/gpt-oss-120b"),
        messages=[{"role": "user", "content": prompt}],
        temperature=0.2,
        response_format={"type": "json_object"},
    )
    return response.choices[0].message.content or ""

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source_video")
    parser.add_argument("--num-clips", type=int, default=5)
    parser.add_argument("--aspect-ratio", default="9:16")
    args = parser.parse_args()
    if not 1 <= args.num_clips <= 10:
        fail("--num-clips must be from 1 to 10.")
    source = str(Path(args.source_video).resolve())
    if not Path(source).is_file():
        fail(f"Source video does not exist: {source}")

    generator_dir = Path("ai-shorts").resolve()
    if not (generator_dir / "shorts_generator").is_dir():
        fail("AI YouTube Shorts Generator repository was not checked out into ai-shorts/.")
    os.environ.setdefault("LOCAL_OUTPUT_DIR", "output/whisper-cache")
    os.environ.setdefault("LOCAL_WHISPER_MODEL", "base")
    os.environ.setdefault("LOCAL_WHISPER_DEVICE", "cpu")
    sys.path.insert(0, str(generator_dir))

    from shorts_generator.local.transcriber import transcribe_local
    from shorts_generator.local.clipper import crop_highlights_local
    import shorts_generator.highlights as highlight_engine

    print("[Whisper] Transcribing source audio...", flush=True)
    transcript = transcribe_local(source)
    if not transcript.get("segments"):
        fail("Whisper returned no speech segments; cannot select transcript-based clips.")

    print("[Gemini] Analyzing visual frames...", flush=True)
    visual_frames = analyze_frames(source, "output/visual-analysis.json")
    transcript["visual_frames"] = visual_frames

    original_build = highlight_engine.build_transcript_text
    def build_transcript_with_visual(data):
        speech = original_build(data)
        visual = data.get("visual_frames", [])
        visual_lines = [
            f"[VISUAL at {float(v['timestamp']):.1f}s] "
            f"scene={v.get('scene','')}; shot={v.get('shot_type','other')}; "
            f"speaker_visible={v.get('speaker_visible', False)}; "
            f"speaker_position=({v.get('speaker_x')},{v.get('speaker_y')}); "
            f"visual_interest={v.get('visual_interest', 3)}/5; "
            f"scene_change={v.get('scene_change', False)}"
            for v in visual
        ]
        return speech + ("\n\nVISUAL FRAME ANALYSIS (Gemini):\n" + "\n".join(visual_lines) if visual_lines else "")
    highlight_engine.build_transcript_text = build_transcript_with_visual

    original_chunk = highlight_engine.chunk_transcript
    def chunk_with_visual(data):
        chunks = original_chunk(data)
        for chunk in chunks:
            offset = float(chunk.get("_offset", 0))
            end = offset + float(chunk.get("duration", 0))
            chunk["segments"] = [
                {**seg, "start": float(seg["start"]) - offset, "end": float(seg["end"]) - offset}
                for seg in chunk.get("segments", [])
            ]
            chunk["visual_frames"] = [
                {**frame, "timestamp": float(frame["timestamp"]) - offset}
                for frame in data.get("visual_frames", [])
                if offset <= float(frame["timestamp"]) <= end + 60
            ]
        return chunks
    highlight_engine.chunk_transcript = chunk_with_visual

    print("[Groq GPT-OSS] Selecting hooks and coherent clip boundaries from transcript + Gemini visual context...", flush=True)
    result = highlight_engine.get_highlights(transcript, num_clips=args.num_clips, llm_fn=groq_llm)
    candidates = result.get("highlights", [])
    ranked = sorted(candidates, key=lambda h: int(h.get("score", 0)), reverse=True)
    selected = ranked[:args.num_clips]
    if not selected:
        fail("AI highlight selection returned no valid clips.")

    print(f"[AI selection] {len(candidates)} candidates; rendering top {len(selected)}.", flush=True)
    rendered = crop_highlights_local(source, selected, aspect_ratio=args.aspect_ratio, out_dir="clips")
    successful = [item for item in rendered if item.get("clip_url") and Path(item["clip_url"]).is_file()]
    if not successful:
        fail("AI selected highlights, but no clips rendered successfully.")

    # The upstream face-aware cropper preserves its native crop dimensions.
    # Normalize every finished clip to the requested 1080x1920 delivery size.
    normalized = []
    for item in successful:
        clip_path = Path(item["clip_url"])
        temp_path = clip_path.with_name(clip_path.stem + ".1080x1920.mp4")
        command = [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(clip_path),
            "-vf", "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            str(temp_path),
        ]
        try:
            subprocess.run(command, check=True)
            os.replace(temp_path, clip_path)
            probe = subprocess.check_output([
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=width,height", "-of", "json", str(clip_path)
            ], text=True)
            dimensions = json.loads(probe)["streams"][0]
            if dimensions.get("width") != 1080 or dimensions.get("height") != 1920:
                fail(f"Output resolution validation failed for {clip_path}: {dimensions}")
            normalized.append(item)
            print(f"[1080x1920 verified] {clip_path}", flush=True)
        except Exception as exc:
            temp_path.unlink(missing_ok=True)
            fail(f"Could not normalize/verify clip {clip_path}: {exc}")
    successful = normalized

    output = {
        "source_video": source,
        "transcription": {"engine": "faster-whisper", "segments": transcript.get("segments", []), "duration": transcript.get("duration", 0)},
        "visual_analysis": {"engine": "Gemini", "frames": visual_frames},
        "selection": {"engine": os.getenv("GROQ_MODEL", "openai/gpt-oss-120b"), "candidates": candidates, "selected": selected},
        "shorts": successful,
    }
    Path("output").mkdir(exist_ok=True)
    Path("output/highlights.json").write_text(json.dumps(output, indent=2), encoding="utf-8")
    print(f"[Complete] {len(successful)} AI-selected clips rendered.", flush=True)
    for item in successful:
        print(f" - {item.get('title')}: {item.get('clip_url')}", flush=True)

if __name__ == "__main__":
    main()
