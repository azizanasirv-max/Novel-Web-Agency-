#!/usr/bin/env python3
"""Generate two luxury-ad voiceovers with NVIDIA Magpie TTS."""

from __future__ import annotations

import io
import json
import os
import sys
import time
import wave
from pathlib import Path

import requests

API_URL = "https://877104f7-e885-42b9-8de8-f6e4c6303969.invocation.api.nvcf.nvidia.com/v1/audio/synthesize"
API_KEY = os.environ.get("NVIDIA_API_KEY", "").strip()
VOICE = "Magpie-Multilingual.EN-US.Aria.Calm"
LANGUAGE = "en-US"
SAMPLE_RATE = 44100
OUT = Path("nvidia-tts-output")

ADS = {
    "handbag": [
        (0.5, "Some bags are made to be carried everywhere."),
        (3.5, "A structured shape with a gold turn-lock and a chain strap."),
        (6.5, "From coffee in the morning to errands in the afternoon."),
        (9.5, "It fits the day, from the street to the shop."),
        (12.5, "One bag, every day. Keep watching to see it up close."),
    ],
    "perfume": [
        (0.5, "Crystal-cut elegance."),
        (3.5, "Made to be noticed."),
        (9.0, "Pink light, held in glass."),
        (11.5, "One mist is all it takes."),
        (15.5, "Crystal, cut to catch the light."),
        (19.5, "Made to stay on your mind."),
        (24.6, "Your signature, in crystal. Ask about the full collection."),
    ],
}


def synthesize(text: str) -> bytes:
    fields = {
        "text": text,
        "language": LANGUAGE,
        "voice": VOICE,
        "encoding": "LINEAR_PCM",
        "sample_rate_hz": str(SAMPLE_RATE),
    }
    files = {key: (None, value) for key, value in fields.items()}
    response = requests.post(
        API_URL,
        headers={"Authorization": f"Bearer {API_KEY}"},
        files=files,
        timeout=(30, 240),
    )
    if not response.ok:
        detail = response.text[:1200]
        if response.status_code in (401, 403):
            raise RuntimeError(
                "NVIDIA rejected the key or this model is not enabled for it "
                f"(HTTP {response.status_code}). Check the NVIDIA API key and "
                "Magpie TTS model access. Response: " + detail
            )
        if response.status_code in (402, 429):
            raise RuntimeError(
                "NVIDIA quota, billing, or rate limit blocked synthesis "
                f"(HTTP {response.status_code}). Response: " + detail
            )
        raise RuntimeError(
            f"NVIDIA TTS request failed (HTTP {response.status_code}): {detail}"
        )
    audio = response.content
    if not audio.startswith(b"RIFF") or b"WAVE" not in audio[:16]:
        raise RuntimeError(
            "NVIDIA returned a successful HTTP response, but it was not a WAV file. "
            f"Content-Type={response.headers.get('Content-Type')!r}; "
            f"first bytes={audio[:24]!r}"
        )
    return audio


def wav_info(audio: bytes):
    with wave.open(io.BytesIO(audio), "rb") as wav:
        params = wav.getparams()
        frames = wav.readframes(wav.getnframes())
    if params.nchannels != 1 or params.sampwidth != 2:
        raise RuntimeError(
            f"Unexpected WAV format: channels={params.nchannels}, "
            f"sample_width={params.sampwidth}; expected mono 16-bit PCM."
        )
    return params, frames


def write_wav(path: Path, params, frames: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(params.nchannels)
        wav.setsampwidth(params.sampwidth)
        wav.setframerate(params.framerate)
        wav.writeframes(frames)


def main():
    if not API_KEY:
        raise RuntimeError(
            "Missing NVIDIA_API_KEY. Add it under GitHub repository "
            "Settings → Secrets and variables → Actions."
        )

    OUT.mkdir(parents=True, exist_ok=True)
    manifest = {
        "provider": "NVIDIA NIM",
        "model": "Magpie TTS Multilingual",
        "voice": VOICE,
        "language": LANGUAGE,
        "sample_rate_hz": SAMPLE_RATE,
        "ads": {},
    }

    for ad_name, cues in ADS.items():
        print(f"\nGenerating {ad_name} narration with {VOICE} ...", flush=True)
        ad_dir = OUT / ad_name
        segment_dir = ad_dir / "segments"
        ad_dir.mkdir(parents=True, exist_ok=True)
        all_frames = []
        first_params = None
        cue_manifest = []

        for index, (start, line) in enumerate(cues, start=1):
            print(f"  [{start:04.1f}s] {line}", flush=True)
            audio = synthesize(line)
            params, frames = wav_info(audio)
            if params.framerate != SAMPLE_RATE:
                raise RuntimeError(
                    f"NVIDIA returned {params.framerate} Hz; expected {SAMPLE_RATE} Hz."
                )
            if first_params is None:
                first_params = params
            elif (params.nchannels, params.sampwidth, params.framerate) != (
                first_params.nchannels, first_params.sampwidth, first_params.framerate
            ):
                raise RuntimeError("NVIDIA returned inconsistent WAV formats.")

            filename = f"{index:02d}_{start:.1f}s.wav"
            write_wav(segment_dir / filename, params, frames)
            duration = len(frames) / (params.framerate * params.nchannels * params.sampwidth)
            cue_manifest.append({
                "sequence": index,
                "start_seconds": start,
                "text": line,
                "file": f"segments/{filename}",
                "duration_seconds": round(duration, 3),
            })
            all_frames.append(frames)
            # Keep the finished track easy to listen to; exact scene starts are
            # preserved in the manifest and individual clips for editor placement.
            if index < len(cues):
                silence_frames = int(0.45 * params.framerate)
                all_frames.append(b"\x00\x00" * silence_frames)
            time.sleep(0.15)

        combined = b"".join(all_frames)
        write_wav(ad_dir / f"{ad_name}_full_narration.wav", first_params, combined)
        manifest["ads"][ad_name] = {
            "full_track": f"{ad_name}/{ad_name}_full_narration.wav",
            "cues": cue_manifest,
        }
        print(
            f"  Saved {ad_dir / f'{ad_name}_full_narration.wav'} "
            f"and {len(cue_manifest)} individual cue files.",
            flush=True,
        )

    (OUT / "timing_manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )
    print("\nSUCCESS: both ad voiceovers were generated.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
