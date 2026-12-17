import os
import pathlib
import requests

API_KEY = os.environ.get("PIXABAY_API_KEY", "").strip()
if not API_KEY:
    raise SystemExit("Missing PIXABAY_API_KEY secret. Add it under repository Settings > Secrets and variables > Actions.")

out = pathlib.Path("openmontage/remotion-composer/public/noire-ad")
out.mkdir(parents=True, exist_ok=True)

queries = [
    os.environ.get("STOCK_QUERY", "luxury perfume bottle cinematic"),
    os.environ.get("DETAIL_QUERY", "perfume spray macro mist"),
]

def choose_video(hit):
    variants = hit.get("videos", {})
    candidates = []
    for name in ("large", "medium", "small", "tiny"):
        item = variants.get(name) or {}
        url = item.get("url")
        width = int(item.get("width") or 0)
        height = int(item.get("height") or 0)
        if url and width >= 480 and height >= 480:
            # Prefer portrait footage, then high pixel area.
            portrait_score = abs((width / height) - (9 / 16))
            candidates.append((portrait_score, -(width * height), item, name))
    if not candidates:
        return None
    candidates.sort(key=lambda x: (x[0], x[1]))
    return candidates[0][2], candidates[0][3]

for i, query in enumerate(queries, 1):
    response = requests.get(
        "https://pixabay.com/api/videos/",
        params={
            "key": API_KEY,
            "q": query,
            "per_page": 30,
            "safesearch": "true",
        },
        timeout=45,
    )
    response.raise_for_status()
    hits = response.json().get("hits", [])
    if not hits:
        raise SystemExit(f"Pixabay returned no videos for query: {query}")

    selected = None
    for hit in hits:
        choice = choose_video(hit)
        if choice:
            selected = (hit, choice[0], choice[1])
            break
    if not selected:
        raise SystemExit(f"No downloadable MP4 video variants found for: {query}")

    hit, video_file, variant = selected
    target = out / f"clip{i}.mp4"
    with requests.get(video_file["url"], stream=True, timeout=90) as download:
        download.raise_for_status()
        with target.open("wb") as file:
            for chunk in download.iter_content(1024 * 1024):
                if chunk:
                    file.write(chunk)

    if target.stat().st_size < 100_000:
        raise SystemExit(f"Downloaded Pixabay clip {i} is unexpectedly small")
    print(
        f"Downloaded Pixabay video {i}; id={hit.get('id')}; "
        f"variant={variant}; resolution={video_file.get('width')}x{video_file.get('height')}; "
        f"bytes={target.stat().st_size}"
    )
