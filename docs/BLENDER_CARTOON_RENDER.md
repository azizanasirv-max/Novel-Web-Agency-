# Blender 5.3 CPU cartoon-render test

This branch adds a **smoke test**, not yet a full render of the Cartoon Shorts Kit story.

## What the workflow does

- Runs on GitHub-hosted Ubuntu 24.04 (CPU only).
- Downloads the official Blender 5.3.0 Linux archive.
- Builds a short, original cartoon-like 3D scene with a character, simple animation, lighting and camera movement.
- Renders with Cycles CPU at 480x854, 24 fps and 8 samples by default.
- Encodes H.264 MP4 and verifies it with ffprobe/ffmpeg.
- Uploads the MP4 and Blender log as a GitHub Actions artifact.

## Run

The workflow starts automatically when its workflow/script files are pushed to this branch. It can also be started manually from **Actions → Blender 5.3 Cartoon Render → Run workflow**.

Manual inputs:
- `frames`: default 48 (2 seconds at 24 fps).
- `samples`: default 8.

## Why this is a smoke test

The supplied `Cartoon_Shorts_Kit_free.zip` includes Blender scripts and artwork, but its example production is not self-contained. The archive's documentation and file inspection show that the Salted Cows example needs external media/assets (voice recording and timing/cue files, cow GLB, HDRIs, and Poly Haven textures). The workflow does not invent those missing assets or claim to have rendered the example story.

## Remaining integration work for a real story render

1. Place the extracted kit in the repository under a stable path (recommended: `rick-style-short/kit/rick-match/`) or upload it to a private asset store and add a secure download step.
2. Supply the example's voice track, word timings, SFX cue JSON, cow GLB, HDRI and texture files. Keep private/licensed media out of public Git history.
3. Port the kit's hard-coded Windows paths/fonts and Windows-only watchdog calls to Linux. Set Cycles to CPU and verify denoising under Blender 5.3.
4. Add a project-render command that invokes the kit's actual shot/render and assembly scripts with the real story configuration. This cannot be safely guessed from the kit's absent external assets.
5. Benchmark one representative real shot before increasing samples, resolution or story duration. A 6-hour job limit still applies.

## Output

After a successful run, open the workflow run in GitHub Actions, scroll to **Artifacts**, and download `blender-5.3-cartoon-cpu-smoke-test`.
