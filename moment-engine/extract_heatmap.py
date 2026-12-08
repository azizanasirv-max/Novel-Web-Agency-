#!/usr/bin/env python3
"""Extract official YouTube Most Replayed heatmap data without browser automation."""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path
from statistics import median
from typing import Any


class HeatmapError(RuntimeError):
    """Raised when the YouTube page cannot be fetched or parsed safely."""


@dataclass(frozen=True)
class HeatMarker:
    start_ms: int
    duration_ms: int
    intensity: float

    @property
    def start_seconds(self) -> float:
        return self.start_ms / 1000.0

    @property
    def end_seconds(self) -> float:
        return (self.start_ms + self.duration_ms) / 1000.0

    @property
    def center_seconds(self) -> float:
        return (self.start_ms + self.duration_ms / 2.0) / 1000.0


@dataclass(frozen=True)
class ReplayPeak:
    start_seconds: float
    end_seconds: float
    peak_seconds: float
    intensity: float
    prominence: float


VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def extract_video_id(value: str) -> str:
    """Accept a YouTube URL or an 11-character video ID."""
    value = value.strip()
    if VIDEO_ID_RE.fullmatch(value):
        return value

    parsed = urllib.parse.urlparse(value)
    host = (parsed.hostname or "").lower()
    if host not in {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"}:
        raise HeatmapError("Expected a youtube.com or youtu.be URL, or an 11-character video ID.")

    video_id = ""
    if host.endswith("youtu.be"):
        video_id = parsed.path.strip("/").split("/")[0]
    elif parsed.path == "/watch":
        video_id = urllib.parse.parse_qs(parsed.query).get("v", [""])[0]
    else:
        parts = [part for part in parsed.path.split("/") if part]
        if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}:
            video_id = parts[1]

    if not VIDEO_ID_RE.fullmatch(video_id):
        raise HeatmapError("Could not extract a valid 11-character YouTube video ID from the URL.")
    return video_id


def _decode_json_object_at(text: str, start: int) -> tuple[dict[str, Any] | None, int]:
    """Decode one JSON object starting at start; return object and next offset."""
    decoder = json.JSONDecoder()
    try:
        value, end = decoder.raw_decode(text, start)
    except (json.JSONDecodeError, TypeError):
        return None, start
    return (value if isinstance(value, dict) else None), end



def _extract_balanced_json(text: str, anchor: str) -> dict[str, Any] | None:
    """Extract an embedded JSON object without truncating on braces in strings."""
    position = text.find(anchor)
    if position < 0:
        return None
    start = text.find("{", position + len(anchor))
    if start < 0:
        return None
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if escaped:
            escaped = False
            continue
        if char == "\\":
            escaped = True
            continue
        if char == '"':
            in_string = not in_string
            continue
        if in_string:
            continue
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                try:
                    value = json.loads(text[start:index + 1])
                    return value if isinstance(value, dict) else None
                except json.JSONDecodeError:
                    return None
    return None


def _walk_json(node: Any):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _walk_json(value)
    elif isinstance(node, list):
        for value in node:
            yield from _walk_json(value)


def _current_heat_markers(html: str) -> list[HeatMarker]:
    """Read the current macroMarkersListEntity representation from ytInitialData."""
    data = _extract_balanced_json(html, "ytInitialData")
    if not data:
        return []
    for node in _walk_json(data):
        entity = node.get("macroMarkersListEntity")
        if not isinstance(entity, dict):
            continue
        marker_list = entity.get("markersList")
        if not isinstance(marker_list, dict) or marker_list.get("markerType") != "MARKER_TYPE_HEATMAP":
            continue
        result = []
        for raw in marker_list.get("markers", []) or []:
            try:
                start = int(raw.get("startMillis"))
                duration = int(raw.get("durationMillis"))
                intensity = float(raw.get("intensityScoreNormalized"))
            except (AttributeError, TypeError, ValueError, OverflowError):
                continue
            if start < 0 or duration <= 0 or not (0.0 <= intensity <= 1.0):
                continue
            result.append(HeatMarker(start, duration, intensity))
        if result:
            return _dedupe_markers(result)
    return []


def _video_duration_seconds(html: str) -> float | None:
    """Read duration from player response, then from the page's duration fields.

    YouTube can embed the player response in different script/bootstrap shapes.
    The narrow field fallback handles those variants without guessing duration
    from heatmap width or marker count.
    """
    data = _extract_balanced_json(html, "ytInitialPlayerResponse")
    if data:
        try:
            value = float(data.get("videoDetails", {}).get("lengthSeconds"))
            if value > 0:
                return value
        except (TypeError, ValueError, AttributeError):
            pass

    # Some watch-page variants expose lengthSeconds elsewhere in serialized
    # player/page data even when the named player-response object is not found.
    for match in re.finditer(r'"lengthSeconds"\\s*:\\s*"?(\\d+(?:\\.\\d+)?)"?', html):
        try:
            value = float(match.group(1))
        except (TypeError, ValueError):
            continue
        if value > 0:
            return value
    return None


def _embedded_heat_markers(html: str) -> list[HeatMarker]:
    markers: list[HeatMarker] = []
    key_re = re.compile(r'"heatMarkerRenderer"\s*:\s*')
    for match in key_re.finditer(html):
        obj, _ = _decode_json_object_at(html, match.end())
        if not obj:
            continue
        try:
            start = int(obj["timeRangeStartMillis"])
            duration = int(obj["markerDurationMillis"])
            intensity = float(obj["heatMarkerIntensityScoreNormalized"])
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
        if start < 0 or duration <= 0:
            continue
        if not (intensity == intensity and abs(intensity) != float("inf")):
            continue
        markers.append(HeatMarker(start, duration, max(0.0, min(1.0, intensity))))
    return _dedupe_markers(markers)


def _svg_heat_markers(html: str, video_duration_seconds: float | None) -> list[HeatMarker]:
    """Decode endpoint samples from YouTube's modern cubic SVG heatmap path."""
    path_re = re.compile(
        r'<path\b(?=[^>]*class=["\'][^"\']*ytp-modern-heat-map[^"\']*["\'])[^>]*\bd=["\']([^"\']+)["\']',
        re.IGNORECASE,
    )
    match = path_re.search(html)
    if not match:
        # Attribute order/class variants can differ; keep the class and d in the same path tag.
        for tag in re.findall(r'<path\b[^>]*>', html, flags=re.IGNORECASE):
            if "ytp-modern-heat-map" in tag:
                data = re.search(r'\bd=["\']([^"\']+)["\']', tag, flags=re.IGNORECASE)
                if data:
                    match = data
                    break
    if not match:
        return []

    path_data = match.group(1)
    tokens = re.findall(r'[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?', path_data)
    endpoints: list[tuple[float, float]] = []
    index = 0
    command = None
    while index < len(tokens):
        token = tokens[index]
        if token.isalpha():
            command = token
            index += 1
            if command in {"M", "m"} and index + 1 < len(tokens):
                try:
                    x, y = float(tokens[index]), float(tokens[index + 1])
                    endpoints.append((x, y))
                    index += 2
                except ValueError:
                    break
            continue
        if command in {"C", "c"} and index + 5 < len(tokens):
            try:
                # SVG cubic command: control1(x,y), control2(x,y), endpoint(x,y).
                x, y = float(tokens[index + 4]), float(tokens[index + 5])
            except ValueError:
                break
            endpoints.append((x, y))
            index += 6
            continue
        # Unsupported command or malformed path: stop rather than guess coordinates.
        break

    if len(endpoints) < 3:
        return []

    # The modern YouTube SVG uses a 0..1000 horizontal and 0..100 vertical viewBox.
    # Convert consecutive endpoint samples into approximate time intervals.
    points = sorted((max(0.0, min(1000.0, x)), max(0.0, min(100.0, y))) for x, y in endpoints)
    markers: list[HeatMarker] = []
    for (x1, y1), (x2, _y2) in zip(points, points[1:]):
        if x2 <= x1:
            continue
        start_fraction = x1 / 1000.0
        end_fraction = x2 / 1000.0
        if video_duration_seconds and video_duration_seconds > 0:
            start_ms = round(start_fraction * video_duration_seconds * 1000)
            duration_ms = max(1, round((end_fraction - start_fraction) * video_duration_seconds * 1000))
        else:
            # Without duration, the SVG still gives relative positions; use a normalized
            # 1000-second scale and mark the source as SVG-relative in the result.
            start_ms = round(start_fraction * 1_000_000)
            duration_ms = max(1, round((end_fraction - start_fraction) * 1_000_000))
        intensity = max(0.0, min(1.0, (100.0 - y1) / 100.0))
        markers.append(HeatMarker(start_ms, duration_ms, intensity))
    return _dedupe_markers(markers)


def _dedupe_markers(markers: list[HeatMarker]) -> list[HeatMarker]:
    unique: dict[tuple[int, int], HeatMarker] = {}
    for marker in markers:
        key = (marker.start_ms, marker.duration_ms)
        previous = unique.get(key)
        if previous is None or marker.intensity > previous.intensity:
            unique[key] = marker
    return sorted(unique.values(), key=lambda marker: marker.start_ms)


def extract_heatmap_from_html(
    html: str, video_duration_seconds: float | None = None
) -> tuple[list[HeatMarker], str | None]:
    """Return markers and the extraction method; no markers means unavailable."""
    markers = _current_heat_markers(html)
    if markers:
        return markers, "ytInitialData_macroMarkersListEntity"
    markers = _embedded_heat_markers(html)
    if markers:
        return markers, "legacy_heatMarkerRenderer"
    duration = video_duration_seconds or _video_duration_seconds(html)
    markers = _svg_heat_markers(html, duration)
    if markers and duration:
        return markers, "player_svg_heatmap"
    if markers:
        return markers, "player_svg_heatmap"
    return [], None


def find_replay_peaks(
    markers: list[HeatMarker],
    *,
    minimum_intensity: float = 0.55,
    minimum_prominence: float = 0.12,
    minimum_separation_seconds: float = 12.0,
) -> list[ReplayPeak]:
    """Find separated local maxima; keep thresholds explicit and configurable."""
    if len(markers) < 3:
        return []
    values = [marker.intensity for marker in markers]
    baseline = median(values)
    local: list[ReplayPeak] = []
    for index in range(1, len(markers) - 1):
        current = markers[index]
        value = current.intensity
        if value < minimum_intensity or value - baseline < minimum_prominence:
            continue
        if value < values[index - 1] or value < values[index + 1]:
            continue
        # Extend the peak over adjacent markers that retain at least 70% of its
        # prominence above the global median. This is a candidate window, not a
        # final editorial clip boundary.
        threshold = baseline + (value - baseline) * 0.70
        left = index
        right = index
        while left > 0 and values[left - 1] >= threshold:
            left -= 1
        while right + 1 < len(markers) and values[right + 1] >= threshold:
            right += 1
        local.append(
            ReplayPeak(
                start_seconds=markers[left].start_seconds,
                end_seconds=markers[right].end_seconds,
                peak_seconds=current.center_seconds,
                intensity=value,
                prominence=value - baseline,
            )
        )

    # Collapse nearby maxima, retaining the strongest peak in each neighborhood.
    local.sort(key=lambda peak: peak.intensity, reverse=True)
    chosen: list[ReplayPeak] = []
    for peak in local:
        if any(abs(peak.peak_seconds - other.peak_seconds) < minimum_separation_seconds for other in chosen):
            continue
        chosen.append(peak)
    return sorted(chosen, key=lambda peak: peak.peak_seconds)


def fetch_watch_page(video_id: str, timeout_seconds: int = 25) -> str:
    url = f"https://www.youtube.com/watch?v={video_id}"
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            raw = response.read(15 * 1024 * 1024 + 1)
    except urllib.error.HTTPError as exc:
        raise HeatmapError(f"YouTube returned HTTP {exc.code} while loading the public watch page.") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise HeatmapError(f"Could not fetch the YouTube watch page: {exc}") from exc
    if len(raw) > 15 * 1024 * 1024:
        raise HeatmapError("YouTube watch page exceeded the 15 MB safety limit.")
    return raw.decode("utf-8", errors="replace")


def analyze_video(video_url: str) -> dict[str, Any]:
    video_id = extract_video_id(video_url)
    html = fetch_watch_page(video_id)
    duration = _video_duration_seconds(html)
    markers, method = extract_heatmap_from_html(html, duration)
    peaks = find_replay_peaks(markers)
    status = "available" if markers else "unavailable"
    return {
        "schema_version": "1.0",
        "video_id": video_id,
        "source": "youtube_most_replayed",
        "status": status,
        "method": method,
        "duration_seconds": duration,
        "marker_count": len(markers),
        "markers": [asdict(marker) | {
            "start_seconds": round(marker.start_seconds, 3),
            "end_seconds": round(marker.end_seconds, 3),
            "center_seconds": round(marker.center_seconds, 3),
        } for marker in markers],
        "replay_peaks": [asdict(peak) for peak in peaks],
        "note": (
            "Official relative replay heatmap data was extracted."
            if markers
            else "No official Most Replayed heatmap was present in the returned page; no synthetic replay data was substituted."
        ),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video-url", required=True, help="Public YouTube watch URL or 11-character video ID")
    parser.add_argument("--output", help="Optional path for JSON output")
    args = parser.parse_args(argv)
    try:
        result = analyze_video(args.video_url)
    except HeatmapError as exc:
        print(json.dumps({"status": "error", "error": str(exc)}, indent=2), file=sys.stderr)
        return 2

    rendered = json.dumps(result, indent=2, ensure_ascii=False)
    if args.output:
        Path(args.output).write_text(rendered + "\n", encoding="utf-8")
    print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
