#!/usr/bin/env python3
"""Render a validated moment-engine handoff through OpenShorts Reframe V2.

The manifest timestamps are absolute source-video seconds. Each interval is
accurately trimmed to its own temporary MP4 before Reframe V2 receives it.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any


def _run(cmd: list[str], *, capture: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd, check=True, text=True,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        stderr=subprocess.PIPE if capture else subprocess.DEVNULL,
    )


def probe(path: Path) -> dict[str, Any]:
    result = _run([
        "ffprobe", "-v", "error", "-show_streams", "-show_format",
        "-of", "json", str(path)
    ], capture=True)
    return json.loads(result.stdout)


def validate_manifest(manifest: dict[str, Any], expected_count: int = 5) -> list[dict[str, Any]]:
    if manifest.get("schema_version") != "1.0":
        raise ValueError("Unsupported handoff schema_version; expected 1.0")
    if manifest.get("component") != "moment-engine-to-openshorts-handoff":
        raise ValueError("Input is not a moment-engine OpenShorts handoff")
    clips = manifest.get("clips")
    if not isinstance(clips, list):
        raise ValueError("Handoff clips must be a list")
    if len(clips) != expected_count or manifest.get("selected_count") != expected_count:
        raise ValueError(
            f"Need exactly {expected_count} eligible clips; handoff contains "
            f"{len(clips)} (selected_count={manifest.get('selected_count')}). "
            "Do not invent or lower the quality gate to fill missing slots."
        )
    seen_ids = set()
    for index, clip in enumerate(clips, 1):
        clip_id = clip.get("clip_id")
        if not isinstance(clip_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", clip_id):
            raise ValueError(f"Clip {index}: clip_id must contain only letters, numbers, '_' or '-'")
        if clip_id in seen_ids:
            raise ValueError(f"Clip {index}: duplicate clip_id")
        seen_ids.add(clip_id)
        if clip.get("rank") != index:
            raise ValueError(f"Clip {clip_id}: ranks must be contiguous and ordered")
        try:
            start = float(clip["source_start_seconds"])
            end = float(clip["source_end_seconds"])
            duration = float(clip["duration_seconds"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Clip {clip_id}: invalid source timestamps") from exc
        if start < 0 or end <= start or abs((end - start) - duration) > 0.15:
            raise ValueError(f"Clip {clip_id}: inconsistent source interval/duration")
        profile = clip.get("editorial_profile", manifest.get("editorial_profile", "shorts"))
        limits = {
            "shorts": (30.0, 50.0),
            "podcast": (30.0, 59.0),
            "action": (1.0, 120.0),
        }
        if profile not in limits:
            raise ValueError(f"Clip {clip_id}: unsupported editorial_profile {profile!r}")
        minimum, maximum = limits[profile]
        if not minimum <= duration <= maximum:
            raise ValueError(
                f"Clip {clip_id}: duration outside the {profile} range "
                f"{minimum:g}-{maximum:g}s"
            )
        if clip.get("boundary_validation", {}).get("status") != "pass":
            raise ValueError(f"Clip {clip_id}: deterministic boundary validation did not pass")
        render = clip.get("render", {})
        if render.get("engine") != "OpenShorts Reframe V2" or render.get("aspect_ratio") != "9:16":
            raise ValueError(f"Clip {clip_id}: incompatible render metadata")
    return clips


def restore_source_caption_band(source_segment: Path, reframed_video: Path,
                              temp_dir: Path, *, band_fraction: float = 0.22) -> None:
    """Restore the original full-width lower caption band after portrait cropping.

    The speaker/action remains actively reframed in the main 9:16 image. A
    narrow strip from the original source bottom is scaled to output width and
    composited at the bottom so burned-in subtitles are not cropped away.
    """
    if not 0.12 <= band_fraction <= 0.35:
        raise ValueError("caption band fraction must be between 0.12 and 0.35")
    source_meta = probe(source_segment)
    source_video = next(
        (s for s in source_meta.get("streams", []) if s.get("codec_type") == "video"), None
    )
    if not source_video:
        raise RuntimeError("Cannot restore captions: source segment has no video stream")
    source_height = int(source_video.get("height", 0))
    if source_height < 2:
        raise RuntimeError("Cannot restore captions: invalid source height")
    band_height = max(2, int(source_height * band_fraction))
    band_height -= band_height % 2
    restored = temp_dir / (reframed_video.stem + "_caption-band.mp4")
    _run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(reframed_video), "-i", str(source_segment),
        "-filter_complex",
        f"[1:v]crop=iw:{band_height}:0:ih-{band_height},scale=1080:-2[captionband];"
        "[0:v][captionband]overlay=x=0:y=H-h:shortest=1:format=auto[v]",
        "-map", "[v]", "-map", "0:a?",
        "-c:v", "libx264", "-preset", "slow", "-crf", "23",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", str(restored),
    ])
    if not restored.is_file() or restored.stat().st_size < 20_000:
        raise RuntimeError("Restoring original caption band produced no usable MP4")
    _run(["ffmpeg", "-v", "error", "-i", str(restored), "-f", "null", "-"])
    # /tmp and the workspace can be separate mounts in Docker/GitHub Actions.
    # Path.replace() calls rename(2), which fails with EXDEV across mounts.
    import shutil
    shutil.copy2(restored, reframed_video)
    restored.unlink()


def render_manifest(manifest_path: Path, source_path: Path, output_dir: Path,
                    expected_count: int = 5, clip_count: int = 5,
                    layout: str = "auto", transcript_path: Path | None = None,
                    caption_style: str = "karaoke", caption_position: str = "bottom",
                    hook_enabled: bool = True, hook_position: str = "top",
                    hook_duration: float = 3.0, video_crf: int = 21, video_preset: str = "medium", audio_bitrate: str = "128k") -> dict[str, Any]:
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Handoff manifest not found: {manifest_path}")
    if not source_path.is_file() or source_path.stat().st_size == 0:
        raise FileNotFoundError(f"Source video missing or empty: {source_path}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    all_clips = validate_manifest(manifest, expected_count)
    if not 1 <= clip_count <= len(all_clips):
        raise ValueError(f"clip_count must be between 1 and {len(all_clips)}")
    if layout not in {"auto", "TRACK", "WIDE", "GENERAL"}:
        raise ValueError("layout must be auto, TRACK, WIDE, or GENERAL")
    if (caption_style != "none" or hook_enabled) and transcript_path is None:
        raise ValueError("The existing Whisper transcript JSON is required when captions or hook text are enabled")
    if transcript_path is not None and not transcript_path.is_file():
        raise FileNotFoundError(f"Whisper transcript not found: {transcript_path}")
    clips = all_clips[:clip_count]
    source_meta = probe(source_path)
    video_streams = [s for s in source_meta.get("streams", []) if s.get("codec_type") == "video"]
    if not video_streams:
        raise ValueError("Source file has no video stream")
    source_width = int(video_streams[0].get("width", 0))
    source_height = int(video_streams[0].get("height", 0))
    source_duration = float(source_meta.get("format", {}).get("duration", 0))
    source_has_audio = any(s.get("codec_type") == "audio" for s in source_meta.get("streams", []))
    soft_subtitle_streams = sum(1 for s in source_meta.get("streams", []) if s.get("codec_type") == "subtitle")
    for clip in clips:
        if float(clip["source_end_seconds"]) > source_duration + 0.15:
            raise ValueError(
                f"{clip['clip_id']}: end timestamp {clip['source_end_seconds']}s "
                f"exceeds source duration {source_duration:.3f}s"
            )

    output_dir.mkdir(parents=True, exist_ok=True)
    # Never let stale files from an earlier/partial attempt masquerade as
    # outputs from this render. A successful run must account for every clip.
    for stale in output_dir.glob("*.mp4"):
        if stale.is_file() and not stale.is_symlink():
            stale.unlink()
    (output_dir / "render-results.json").unlink(missing_ok=True)
    output_files = []
    # Import only after validating the manifest/source. The standalone Docker
    # image puts this directory on sys.path and provides Reframe V2 dependencies.
    import reframe_v2
    try:
        from .caption_renderer import write_clip_ass
        from .source_caption_cleanup import inspect_source_captions
    except ImportError:
        from caption_renderer import write_clip_ass
        from source_caption_cleanup import inspect_source_captions

    with tempfile.TemporaryDirectory(prefix="openshorts_handoff_") as temp:
        temp_dir = Path(temp)
        for clip in clips:
            clip_id = clip["clip_id"]
            start = float(clip["source_start_seconds"])
            duration = float(clip["duration_seconds"])
            segment = temp_dir / f"{clip_id}_source_segment.mp4"
            final_path = output_dir / f"{clip_id}.mp4"
            print(
                f"[OpenShorts adapter] rank={clip['rank']} {clip_id} "
                f"source={start:.3f}-{start + duration:.3f}s",
                flush=True,
            )
            # Input-side -ss uses FFmpeg accurate seeking while decoding from
            # the preceding keyframe; re-encoding makes the segment boundary
            # exact instead of carrying keyframe-copy timestamp drift.
            segment_cmd = [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-ss", f"{start:.3f}", "-i", str(source_path),
                "-t", f"{duration:.3f}",
            ]
            segment_cmd.extend([
                "-map", "0:v:0", "-map", "0:a?", "-map", "0:s?",
                "-c:v", "libx264", "-preset", video_preset, "-crf", str(video_crf),
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", audio_bitrate,
                "-c:s", "mov_text", "-movflags", "+faststart", str(segment),
            ])
            _run(segment_cmd)
            if not segment.is_file() or segment.stat().st_size < 20_000:
                raise RuntimeError(f"{clip_id}: FFmpeg did not produce a valid trimmed segment")

            # Inspect captions without altering source pixels. Hardcoded captions
            # remain in the image; separate subtitle streams are burned into the segment.
            caption_detection = inspect_source_captions(
                segment, soft_subtitle_streams=soft_subtitle_streams
            )
            if soft_subtitle_streams:
                burned = temp_dir / f"{clip_id}_soft-subtitles-burned.mp4"
                _run([
                    "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                    "-i", str(segment), "-vf",
                    f"subtitles=filename={segment.as_posix()}:si=0",
                    "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264",
                    "-preset", video_preset, "-crf", str(video_crf), "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", audio_bitrate, "-movflags", "+faststart",
                    str(burned),
                ])
                if not burned.is_file() or burned.stat().st_size < 20_000:
                    raise RuntimeError(f"{clip_id}: soft subtitle burn-in failed")
                burned.replace(segment)

            try:
                # Preserve the complete source frame and any original hardcoded captions.
                # Let Reframe V2 classify each scene and run its active camera
                # tracker. FULL_FRAME is a passthrough/letterbox mode, not a
                # reframing mode, and must never be forced for this pipeline.
                reframe_v2.render(
                    str(segment), str(final_path), 9 / 16,
                    watermark=False,
                )
                if caption_detection["has_captions"]:
                    restore_source_caption_band(segment, final_path, temp_dir)
                    print(f"[OpenShorts adapter] Restored original lower caption band for {clip_id}", flush=True)
                if not final_path.is_file() or final_path.stat().st_size < 20_000:
                    raise RuntimeError("renderer returned without a usable MP4")
                meta = probe(final_path)
                streams = meta.get("streams", [])
                videos = [s for s in streams if s.get("codec_type") == "video"]
                audios = [s for s in streams if s.get("codec_type") == "audio"]
                if not videos:
                    raise RuntimeError("rendered file has no video stream")
                video = videos[0]
                if (video.get("codec_name"), int(video.get("width", 0)), int(video.get("height", 0))) != ("h264", 1080, 1920):
                    raise RuntimeError(
                        f"expected 1080x1920 H.264, got "
                        f"{video.get('codec_name')} {video.get('width')}x{video.get('height')}"
                    )
                if source_has_audio and not audios:
                    raise RuntimeError("source has audio but rendered MP4 lost its audio stream")
                output_duration = float(meta.get("format", {}).get("duration", 0))
                if abs(output_duration - duration) > 1.25:
                    raise RuntimeError(
                        f"render duration {output_duration:.3f}s differs from "
                        f"selected interval {duration:.3f}s"
                    )
                # The source podcast already has burned-in captions. Preserve
                # those original pixels and do not duplicate them with Whisper text
                # or a second hook overlay. Whisper captions remain a fallback only
                # for sources where no original captions are detected.
                effective_caption_style = "none" if caption_detection["has_captions"] else caption_style
                effective_hook_enabled = hook_enabled and not caption_detection["has_captions"]
                caption_word_count = 0
                if effective_caption_style != "none" or effective_hook_enabled:
                    ass_path = temp_dir / f"{clip_id}.ass"
                    rendered_word_count = write_clip_ass(
                        transcript_path, clip, ass_path,
                        caption_style=effective_caption_style,
                        caption_position=caption_position,
                        hook_enabled=effective_hook_enabled,
                        hook_position=hook_position,
                        hook_duration=hook_duration,
                    )
                    caption_word_count = rendered_word_count if effective_caption_style != "none" else 0
                    captioned_path = temp_dir / f"{clip_id}_captioned.mp4"
                    _run([
                        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                        "-i", str(final_path),
                        "-vf", f"subtitles=filename={ass_path}:fontsdir=/usr/share/fonts/truetype/dejavu",
                        "-map", "0:v:0", "-map", "0:a?",
                        "-c:v", "libx264", "-preset", "slow", "-crf", "23",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", audio_bitrate,
                        "-movflags", "+faststart", str(captioned_path),
                    ])
                    if not captioned_path.is_file() or captioned_path.stat().st_size < 20_000:
                        raise RuntimeError(f"{clip_id}: caption burn-in produced no usable MP4")
                    captioned_meta = probe(captioned_path)
                    captioned_video = next(
                        (x for x in captioned_meta.get("streams", []) if x.get("codec_type") == "video"), None
                    )
                    if not captioned_video or (
                        captioned_video.get("codec_name"),
                        int(captioned_video.get("width", 0)),
                        int(captioned_video.get("height", 0)),
                    ) != ("h264", 1080, 1920):
                        raise RuntimeError(f"{clip_id}: captioned MP4 failed 1080x1920 H.264 validation")
                    captioned_duration = float(captioned_meta.get("format", {}).get("duration", 0))
                    if abs(captioned_duration - duration) > 1.25:
                        raise RuntimeError(f"{clip_id}: caption pass changed clip duration")
                    captioned_audios = [
                        x for x in captioned_meta.get("streams", []) if x.get("codec_type") == "audio"
                    ]
                    if source_has_audio and not captioned_audios:
                        raise RuntimeError(f"{clip_id}: caption pass lost audio")
                    _run(["ffmpeg", "-v", "error", "-i", str(captioned_path), "-f", "null", "-"])
                    # /tmp and the workspace may be different filesystems in Docker.
                    # Copy to a staging file beside the destination, then atomically replace.
                    staging_path = final_path.with_name(final_path.stem + ".captioned-staging.mp4")
                    try:
                        shutil.copy2(captioned_path, staging_path)
                        if not staging_path.is_file() or staging_path.stat().st_size < 20_000:
                            raise RuntimeError(f"{clip_id}: could not stage captioned MP4 in output filesystem")
                        staging_path.replace(final_path)
                    finally:
                        staging_path.unlink(missing_ok=True)
                    captioned_path.unlink(missing_ok=True)
                    meta = captioned_meta
                    streams = meta.get("streams", [])
                    videos = [x for x in streams if x.get("codec_type") == "video"]
                    audios = [x for x in streams if x.get("codec_type") == "audio"]
                    video = videos[0]
                    output_duration = captioned_duration
                else:
                    _run(["ffmpeg", "-v", "error", "-i", str(final_path), "-f", "null", "-"])
            except Exception:
                final_path.unlink(missing_ok=True)
                raise

            record = {
                "clip_id": clip_id,
                "rank": clip["rank"],
                "file": final_path.name,
                "source_start_seconds": start,
                "source_end_seconds": round(start + duration, 3),
                "selected_duration_seconds": duration,
                "rendered_duration_seconds": round(output_duration, 3),
                "width": 1080,
                "height": 1920,
                "video_codec": "h264",
                "audio_present": bool(audios),
                "file_size_bytes": final_path.stat().st_size,
                "final_score": clip.get("final_score"),
                "nvidia_editorial_score": clip.get("nvidia_editorial_score"),
                "transcript": clip.get("transcript", ""),
                "editorial_reason": clip.get("editorial_reason", ""),
                "caption_style": effective_caption_style,
                "caption_position": caption_position,
                "caption_policy": "preserve_original_or_add_whisper",
                
                
                "caption_words": caption_word_count,
                "hook_enabled": effective_hook_enabled,
                "hook_position": hook_position if effective_hook_enabled else None,
                "hook_duration_seconds": hook_duration if effective_hook_enabled else 0,
                "layout": layout,
                "validation": "passed",
            }
            output_files.append(record)
            print(
                f"[OpenShorts adapter] PASS {clip_id}: "
                f"1080x1920 H.264, {output_duration:.2f}s, "
                f"{final_path.stat().st_size:,} bytes",
                flush=True,
            )

    result = {
        "schema_version": "1.0",
        "component": "openshorts-v2-rendered-clips",
        "status": "success",
        "source_video": str(source_path),
        "rendered_count": len(output_files),
        "expected_count": clip_count,
        "layout": layout,
        "caption_style": caption_style,
        "caption_position": caption_position,
        "caption_policy": "preserve_original_or_add_whisper",
                "source_caption_detection": caption_detection,
        "hook_enabled": hook_enabled,
        "hook_position": hook_position if hook_enabled else None,
        "hook_duration_seconds": hook_duration if hook_enabled else 0,
        "aspect_ratio": "9:16",
        "clips": output_files,
    }
    (output_dir / "render-results.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[OpenShorts adapter] SUCCESS: {len(output_files)} final MP4 clips", flush=True)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--expected-count", type=int, default=5,
                        help="Number of selected clips in the source manifest")
    parser.add_argument("--clip-count", type=int, default=5, help="Render the top N ranked clips")
    parser.add_argument("--layout", choices=["auto", "TRACK", "WIDE", "GENERAL"], default="auto")
    parser.add_argument("--transcript", type=Path, default=None,
                        help="Existing Whisper word-level transcript JSON; no transcription is run")
    parser.add_argument("--caption-style", choices=["karaoke", "clean", "none"], default="karaoke")
    parser.add_argument("--caption-position", choices=["top", "center", "bottom"], default="bottom")
    parser.add_argument("--hook", choices=["on", "off"], default="on")
    parser.add_argument("--hook-position", choices=["top", "bottom"], default="top")
    parser.add_argument("--hook-duration", type=float, choices=[2, 3, 4, 5, 6, 7, 8, 9, 10], default=3)
    parser.add_argument("--video-crf", type=int, choices=range(16, 29), default=21)
    parser.add_argument("--video-preset", choices=["medium", "slow"], default="medium")
    parser.add_argument("--audio-bitrate", choices=["96k", "128k", "160k"], default="128k")
    args = parser.parse_args()
    render_manifest(
        args.manifest, args.source, args.output, args.expected_count,
        clip_count=args.clip_count, layout=args.layout, transcript_path=args.transcript,
        caption_style=args.caption_style, caption_position=args.caption_position,
        hook_enabled=args.hook == "on", hook_position=args.hook_position,
        hook_duration=args.hook_duration,
        video_crf=args.video_crf, video_preset=args.video_preset,
        audio_bitrate=args.audio_bitrate,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
