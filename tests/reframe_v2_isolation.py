"""Integration test for OpenShorts Reframe V2 without Gemini credentials.

Run inside the upstream CPU Docker image. Uses OpenShorts' own render() entry
point and forces only strategies whose current renderer implementation can
construct all required layout geometry without the app's Gemini layout picker.
"""
import os
import sys
from pathlib import Path

source = Path(sys.argv[1])
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

# Ensure no Google/Gemini API key can be picked up from the runner.
for key in ("GOOGLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI",
            "GOOGLE_CLOUD_PROJECT", "GOOGLE_APPLICATION_CREDENTIALS"):
    os.environ.pop(key, None)

os.environ.update({
    "SPLIT_LAYOUT": "0",
    "SCREENCAST_LAYOUT": "0",
    "PUNCH_IN": "0",
    "GPU_RENDER": "0",
    "GPU_DECODE": "0",
    "FFMPEG_ENCODER": "x264",
})

import reframe_v2

# 9:16 output. GENERAL tests the blurred-backdrop composition; WIDE preserves
# the full source width; TRACK exercises the camera trajectory/local detector
# path. No automatic clip selection or transcription is invoked.
for strategy in ("GENERAL", "WIDE", "TRACK"):
    target = out / f"{strategy.lower()}.mp4"
    print(f"[Isolation test] strategy={strategy}", flush=True)
    reframe_v2.render(str(source), str(target), 9 / 16,
                      force_strategy=strategy, watermark=False)
    if not target.is_file() or target.stat().st_size < 20_000:
        raise SystemExit(f"Missing or undersized output for {strategy}: {target}")
    print(f"[Isolation test] PASS {target.name}: {target.stat().st_size:,} bytes",
          flush=True)

print("PASS: Reframe V2 rendered three MP4 layouts with Gemini credentials absent.")
