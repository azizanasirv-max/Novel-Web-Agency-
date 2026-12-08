"""Seven-layout CPU integration test for the extracted OpenShorts renderer.

This validates real FFmpeg rendering/filtergraph paths without cloud AI.
Layout detections are deterministic fixtures: this tests renderer execution,
not the accuracy of face/screen detection on real footage.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

source = Path(sys.argv[1])
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

for key in (
    "GOOGLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_GENAI_USE_VERTEXAI",
):
    os.environ.pop(key, None)

os.environ.update({
    "SCENE_ENGINE": "pyscenedetect",
    "SPLIT_LAYOUT": "1",
    "SCREENCAST_LAYOUT": "1",
    "SPEAKER_SIGNAL": "1",
    "SPEAKER_CUT": "1",
    "PUNCH_IN": "0",
    "GPU_RENDER": "0",
    "GPU_DECODE": "0",
    "FFMPEG_ENCODER": "x264",
})

import active_speaker
import camera_inset
import reframe_v2
import screencast_layout
import split_layout

# One scene, two plausible face centres in the source frame.
face_pair = ((330.0, 350.0, 150.0, 180.0),
             (950.0, 350.0, 150.0, 180.0))
split_layout.detect_split_scenes = lambda *_args, **_kwargs: {0: face_pair}
active_speaker.verdicts_for_scene = lambda *_args, **_kwargs: (
    [0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1]
)
active_speaker.ENABLED = True
active_speaker.CUT_MODE = True
screencast_layout.ENABLED = True

# Deterministic inset box: x, y, width, height.
inset_box = (760, 360, 440, 330)
camera_inset.detect = lambda *_args, **_kwargs: inset_box
camera_inset.present_in_scene = lambda *_args, **_kwargs: True

# Explicit screen geometry (face centre x/y, then content x/width).
screen_geometry = (360.0, 360.0), (0, 620)
screencast_layout.detect_screencast_scenes = (
    lambda _video, _scenes, _strategies, _ranges:
    {0: ("SCREENCAST", screen_geometry)}
)

cases = [
    ("GENERAL", "GENERAL", None),
    ("WIDE", "WIDE", None),
    ("TRACK", "TRACK", None),
    ("SPLIT", "GENERAL", None),
    ("ALTERNATE", "GENERAL", None),
    ("INSET", "TRACK", [(0.0, 10.0, "fixture")]),
    ("SCREENCAST", "TRACK", [(0.0, 10.0, "fixture")]),
]

for layout, forced, content_ranges in cases:
    # Configure the screen-plan fixture separately for INSET vs SCREENCAST.
    if layout == "INSET":
        screencast_layout.detect_screencast_scenes = (
            lambda _video, _scenes, _strategies, _ranges:
            {0: ("INSET", None)}
        )
    elif layout == "SCREENCAST":
        camera_inset.detect = lambda *_args, **_kwargs: None
        screencast_layout.detect_screencast_scenes = (
            lambda _video, _scenes, _strategies, _ranges:
            {0: ("SCREENCAST", screen_geometry)}
        )

    target = out / f"{layout.lower()}.mp4"
    print(f"[Seven-layout test] rendering {layout}", flush=True)
    reframe_v2.render(
        str(source), str(target), 9 / 16,
        content_ranges=content_ranges,
        force_strategy=forced,
        watermark=False,
    )
    if not target.is_file() or target.stat().st_size < 20_000:
        raise RuntimeError(f"{layout}: output missing or too small")

    probe = subprocess.run(
        [
            "ffprobe", "-v", "error", "-show_streams", "-show_format",
            "-of", "json", str(target),
        ],
        check=True, capture_output=True, text=True,
    )
    metadata = json.loads(probe.stdout)
    videos = [s for s in metadata["streams"] if s.get("codec_type") == "video"]
    audios = [s for s in metadata["streams"] if s.get("codec_type") == "audio"]
    if not videos:
        raise RuntimeError(f"{layout}: no video stream")
    v = videos[0]
    if (v.get("codec_name"), v.get("width"), v.get("height")) != (
        "h264", 1080, 1920
    ):
        raise RuntimeError(f"{layout}: unexpected video stream {v}")
    if not audios:
        raise RuntimeError(f"{layout}: audio stream was lost")
    duration = float(metadata["format"].get("duration", 0))
    if duration < 3.0:
        raise RuntimeError(f"{layout}: suspicious output duration {duration}")
    # Decode the entire output to catch corrupt packets and broken filtergraphs.
    subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(target), "-f", "null", "-"],
        check=True, capture_output=True,
    )
    print(
        f"[Seven-layout test] PASS {layout}: "
        f"{target.stat().st_size:,} bytes; H.264 1080x1920; audio; "
        f"{duration:.2f}s; full decode OK",
        flush=True,
    )

print(
    "PASS: all seven Reframe V2 layout render paths completed on CPU "
    "with cloud-AI credentials absent. Detection was fixture-driven.",
    flush=True,
)
