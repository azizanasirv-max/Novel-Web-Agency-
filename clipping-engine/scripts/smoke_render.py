"""Run an end-to-end, token-free preview check and render a licensed sample clip."""
import json
import os
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit, parse_qs
from urllib.request import Request, urlopen

TOKEN = os.environ["CLIPPER_API_TOKEN"]
BASE = "http://127.0.0.1:8787"
SOURCE = "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
OUT = Path("/tmp/novel-clipping-preview")
OUT.mkdir(parents=True, exist_ok=True)

def request(url, method="GET", payload=None, headers=None, timeout=120):
    data = json.dumps(payload).encode() if payload is not None else None
    h = dict(headers or {})
    if data is not None:
        h["Content-Type"] = "application/json"
    req = Request(url, data=data, headers=h, method=method)
    with urlopen(req, timeout=timeout) as response:
        raw = response.read()
        return response.status, raw

# Wait for the trycloudflare hostname to propagate through public DNS.
public_url = Path("/tmp/novel-clipping-preview-url.txt").read_text().strip()
parts = urlsplit(public_url)
public_base = f"{parts.scheme}://{parts.netloc}"
query_token = parse_qs(parts.query).get("access", [""])[0]
if query_token != TOKEN:
    raise RuntimeError("Preview URL access key does not match the API process")

last_error = None
for attempt in range(24):
    try:
        status, health = request(public_base + "/health", timeout=15)
        if status == 200:
            break
        last_error = RuntimeError(f"public health returned HTTP {status}")
    except (URLError, TimeoutError, OSError) as exc:
        last_error = exc
    time.sleep(5)
else:
    raise RuntimeError(f"public tunnel did not become reachable after 120 seconds: {last_error}")

try:
    request(public_base + "/", timeout=20)
    raise RuntimeError("Private preview unexpectedly allowed unauthenticated access")
except HTTPError as exc:
    if exc.code != 401:
        raise
status, page = request(public_url, timeout=45)
if status != 200 or b"Unified Clipping Engine" not in page or b"Render test clips" not in page:
    raise RuntimeError("Public preview returned an unexpected page or permission response")

headers = {"Authorization": "Bearer " + TOKEN}
campaign = {
    "campaign_id": "big-buck-bunny-preview",
    "name": "Big Buck Bunny end-to-end preview",
    "niche": "general",
    "source_rights_confirmed": True,
    "platforms": ["shorts"],
    "aspect_ratio": "9:16",
    "width": 720,
    "height": 1280,
    "min_clip_seconds": 18,
    "max_clip_seconds": 42,
    "output_count": 2,
    "caption_style": "basic",
    "caption_theme": "bold_pop",
    "caption_position": "bottom",
    "speaker_labels": False,
    "speaker_identification": False,
    "visual_analysis": True,
    "composition": "auto",
    "vision_sample_interval": 4,
    "vision_max_samples": 120,
}
request(BASE + "/v1/campaigns", "POST", campaign, headers)
_, raw = request(BASE + "/v1/jobs", "POST",
                 {"campaign_id": campaign["campaign_id"], "source_url": SOURCE}, headers)
job = json.loads(raw)["job_id"]
print("Created job:", job, flush=True)
try:
    _, raw = request(BASE + f"/v1/jobs/{job}/run", "POST", {}, headers, timeout=2400)
    run_response = json.loads(raw)
except HTTPError as exc:
    _, state_raw = request(BASE + f"/v1/jobs/{job}", headers=headers)
    failed_state = json.loads(state_raw)
    raise RuntimeError("render endpoint failed: " + str(failed_state.get("error") or exc.read().decode(errors="replace"))) from exc
_, raw = request(BASE + f"/v1/jobs/{job}", headers=headers)
job_state = json.loads(raw)
result = job_state.get("result") or run_response.get("result")
if job_state.get("status") != "completed" or not result or not result.get("clips"):
    raise RuntimeError("Render did not complete with clips: " + json.dumps(job_state)[:3000])

links = []
for index, clip in enumerate(result["clips"], 1):
    key = clip["object_key"]
    clip_url = public_base + "/v1/clips/" + quote(key, safe="") + "?access=" + quote(TOKEN)
    status, data = request(clip_url, timeout=120)
    if status != 200 or len(data) < 10_000:
        raise RuntimeError(f"Clip {index} public retrieval failed or file is too small")
    path = OUT / f"novel-clip-{index:02d}.mp4"
    path.write_bytes(data)
    links.append({
        "file": path.name,
        "url": clip_url,
        "bytes": len(data),
        "start": clip.get("start"),
        "end": clip.get("end"),
        "score": clip.get("score"),
        "composition": clip.get("composition"),
    })

report = {
    "job_id": job,
    "status": "completed",
    "selection_method": result.get("selection_method"),
    "source": result.get("source"),
    "vision": result.get("vision"),
    "diarization": result.get("diarization"),
    "warning": result.get("warning"),
    "clips": links,
}
(OUT / "render-report.json").write_text(json.dumps(report, indent=2))
(OUT / "clip-preview-links.txt").write_text("\n".join(x["url"] for x in links) + "\n")
summary = os.getenv("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a") as f:
        f.write("## Big Buck Bunny render passed\n\n")
        f.write(f"Job: `{job}` · selection: `{result.get('selection_method')}`\n\n")
        for i, item in enumerate(links, 1):
            f.write(f"{i}. [Open rendered MP4]({item['url']}) — {item['bytes']:,} bytes\n")
print(json.dumps(report, indent=2), flush=True)
