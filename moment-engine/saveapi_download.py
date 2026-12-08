#!/usr/bin/env python3
"""Download the requested YouTube source MP4 through the existing SaveAPI account."""
from __future__ import annotations

import argparse
import os
import re
import time
from pathlib import Path
from urllib.parse import urlparse

import requests


def api_get(session, root, headers, endpoint, params, attempts=4):
    for attempt in range(1, attempts + 1):
        try:
            response = session.get(
                f"{root}/{endpoint}", headers=headers, params=params,
                timeout=(20, 90),
            )
        except requests.RequestException as exc:
            if attempt == attempts:
                raise RuntimeError(f"SaveAPI {endpoint} network failure: {type(exc).__name__}: {exc}") from exc
            delay = min(3 * (2 ** (attempt - 1)), 20)
            print(f"[SaveAPI] {endpoint} network error; retrying in {delay}s ({attempt}/{attempts}).", flush=True)
            time.sleep(delay)
            continue

        if response.status_code in (408, 429, 500, 502, 503, 504) and attempt < attempts:
            try:
                delay = int(response.headers.get("Retry-After", ""))
            except ValueError:
                delay = min(3 * (2 ** (attempt - 1)), 20)
            delay = min(max(delay, 1), 45)
            print(f"[SaveAPI] {endpoint} HTTP {response.status_code}; retrying in {delay}s ({attempt}/{attempts}).", flush=True)
            time.sleep(delay)
            continue

        try:
            data = response.json()
        except ValueError as exc:
            raise RuntimeError(f"SaveAPI {endpoint} returned non-JSON HTTP {response.status_code}.") from exc
        if not response.ok or not data.get("success"):
            error = data.get("error") or {}
            raise RuntimeError(
                f"SaveAPI {endpoint}: {error.get('code', response.status_code)}: "
                f"{error.get('message', 'request failed')}"
            )
        credits = response.headers.get("X-Credits-Remaining")
        if credits:
            print(f"[SaveAPI] Credits remaining: {credits}", flush=True)
        return data
    raise RuntimeError(f"SaveAPI {endpoint} failed after {attempts} attempts.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--output", type=Path, default=Path("downloads/source-video.mp4"))
    args = parser.parse_args()

    key = os.environ.get("DLGRAM_API_KEY", "").strip()
    if not key:
        raise SystemExit("DLGRAM_API_KEY secret is missing.")
    parsed = urlparse(args.url)
    if parsed.scheme != "https" or parsed.hostname not in {
        "youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"
    }:
        raise SystemExit("Provide a valid HTTPS YouTube URL.")

    root = "https://api.saveapi.org/v1/youtube"
    session = requests.Session()
    headers = {"Authorization": f"Bearer {key}"}

    print("[SaveAPI] Retrieving available source formats...", flush=True)
    info = api_get(session, root, headers, "info", {"url": args.url})
    formats = [item for item in (info.get("formats") or []) if item.get("quality")]

    def quality_height(item):
        match = re.search(r"(\d+)", str(item.get("quality", "")))
        return int(match.group(1)) if match else -1

    video_formats = [item for item in formats if item.get("type", "video") == "video"]
    candidates = video_formats or formats
    eligible = [item for item in candidates if 0 < quality_height(item) <= 1080]
    if not eligible:
        raise RuntimeError("SaveAPI returned no usable video format at or below 1080p.")
    chosen = max(eligible, key=quality_height)
    quality = str(chosen["quality"])
    print(f"[SaveAPI] Requesting source quality {quality}...", flush=True)

    created = api_get(session, root, headers, "create", {"url": args.url, "quality": quality}, attempts=1)
    download_url = created.get("url")
    if urlparse(download_url or "").scheme != "https":
        raise RuntimeError("SaveAPI returned no valid HTTPS download URL.")

    args.output.parent.mkdir(parents=True, exist_ok=True)

    def stream(url):
        for attempt in range(1, 6):
            args.output.unlink(missing_ok=True)
            try:
                with session.get(url, stream=True, timeout=(30, 300)) as response:
                    if response.status_code == 410:
                        return False
                    if response.status_code in (429, 500, 502, 503, 504) and attempt < 5:
                        delay = min(5 * (2 ** (attempt - 1)), 45)
                        print(f"[SaveAPI] Download endpoint HTTP {response.status_code}; retrying in {delay}s.", flush=True)
                        time.sleep(delay)
                        continue
                    response.raise_for_status()
                    with args.output.open("wb") as output:
                        for chunk in response.iter_content(1024 * 1024):
                            if chunk:
                                output.write(chunk)
                if args.output.exists() and args.output.stat().st_size > 0:
                    return True
                raise RuntimeError("SaveAPI returned an empty source file.")
            except requests.RequestException as exc:
                if attempt == 5:
                    raise RuntimeError(f"SaveAPI download failed: {type(exc).__name__}: {exc}") from exc
                delay = min(5 * (2 ** (attempt - 1)), 45)
                print(f"[SaveAPI] Download network error; retrying in {delay}s.", flush=True)
                time.sleep(delay)
        return False

    print("[SaveAPI] Downloading source MP4...", flush=True)
    if not stream(download_url):
        print("[SaveAPI] Signed URL expired; requesting one fresh link.", flush=True)
        created = api_get(session, root, headers, "create", {"url": args.url, "quality": quality}, attempts=1)
        fresh_url = created.get("url")
        if urlparse(fresh_url or "").scheme != "https" or not stream(fresh_url):
            raise RuntimeError("SaveAPI fresh download URL expired or returned an empty source.")
    print(f"[SaveAPI] Source downloaded: {args.output.stat().st_size:,} bytes ({quality}).", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
