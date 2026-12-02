#!/usr/bin/env python3
"""Download a permitted YouTube video through the configured SaveAPI account."""
import os, re
from pathlib import Path
from urllib.parse import urlparse
import requests

key=os.environ.get("DLGRAM_API_KEY","").strip()
url=os.environ.get("VIDEO_URL","").strip()
if not key: raise SystemExit("DLGRAM_API_KEY secret is missing.")
if urlparse(url).scheme!="https": raise SystemExit("Provide an HTTPS video URL.")
session=requests.Session()
headers={"Authorization":f"Bearer {key}"}
root="https://api.saveapi.org/v1/youtube"

def get(endpoint,params,timeout):
    response=session.get(f"{root}/{endpoint}",headers=headers,params=params,timeout=timeout)
    try: data=response.json()
    except ValueError: raise RuntimeError(f"SaveAPI {endpoint}: non-JSON HTTP {response.status_code}")
    if not response.ok or not data.get("success"):
        err=data.get("error") or {}
        raise RuntimeError(f"SaveAPI {endpoint}: {err.get('code',response.status_code)}: {err.get('message','unknown error')}")
    credit=response.headers.get("X-Credits-Remaining")
    if credit: print(f"[SaveAPI] Credits remaining: {credit}",flush=True)
    return data

print("[SaveAPI] Retrieving video formats...",flush=True)
info=get("info",{"url":url},60)
formats=[f for f in (info.get("formats") or []) if f.get("quality")]
if not formats: raise SystemExit("SaveAPI returned no downloadable formats.")
def q(f):
    m=re.search(r"(\d+)",str(f.get("quality","")))
    return int(m.group(1)) if m else -1
videos=[f for f in formats if f.get("type","video")=="video"] or formats
eligible=[f for f in videos if 0<q(f)<=1080]
chosen=max(eligible or videos,key=q)
quality=str(chosen["quality"])
print(f"[SaveAPI] Requesting {quality} source...",flush=True)
made=get("create",{"url":url,"quality":quality},90)
link=made.get("url")
if not link or urlparse(link).scheme!="https": raise SystemExit("SaveAPI returned no valid HTTPS download link.")
out=Path("downloads/source-video.mp4");out.parent.mkdir(parents=True,exist_ok=True)
def download(link):
    with session.get(link,stream=True,timeout=(30,300)) as response:
        if response.status_code==410:return False
        response.raise_for_status()
        with out.open("wb") as f:
            for chunk in response.iter_content(1024*1024):
                if chunk:f.write(chunk)
    return out.exists() and out.stat().st_size>0
if not download(link):
    out.unlink(missing_ok=True)
    link=get("create",{"url":url,"quality":quality},90).get("url")
    if not link or not download(link):raise SystemExit("SaveAPI signed download URL expired.")
print(f"[SaveAPI] Downloaded {out.stat().st_size} bytes ({quality}).",flush=True)
