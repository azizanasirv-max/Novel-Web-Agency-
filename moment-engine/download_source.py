#!/usr/bin/env python3
"""YouTube MP4 downloader: SaveAPI primary, VideoDL fallback."""
from __future__ import annotations
import argparse, os, re, time
from pathlib import Path
from urllib.parse import urlparse
import requests
from extract_heatmap import extract_video_id

SAVEAPI = "https://api.saveapi.org/v1/youtube"
VIDEODL = "https://api.videodl.app"

def _json(response, provider):
    try: data = response.json()
    except ValueError as exc: raise RuntimeError(f"{provider} returned non-JSON HTTP {response.status_code}") from exc
    if not response.ok:
        err = data.get("error") or {}
        raise RuntimeError(f"{provider} HTTP {response.status_code}: {data.get('error_label') or err.get('message') or err.get('code') or 'request failed'}")
    return data

def _stream(session, url, output, provider):
    parsed = urlparse(url or "")
    if parsed.scheme != "https" or not parsed.hostname:
        raise RuntimeError(f"{provider} returned an invalid HTTPS file URL")
    output.parent.mkdir(parents=True, exist_ok=True)
    part = output.with_suffix(output.suffix + ".part")
    part.unlink(missing_ok=True)
    try:
        with session.get(url, stream=True, timeout=(30, 300)) as response:
            if response.status_code in (408,429,500,502,503,504):
                raise RuntimeError(f"{provider} file endpoint HTTP {response.status_code}")
            response.raise_for_status()
            if "text/html" in response.headers.get("Content-Type","").lower():
                raise RuntimeError(f"{provider} returned HTML instead of video")
            with part.open("wb") as stream:
                for chunk in response.iter_content(1024*1024):
                    if chunk: stream.write(chunk)
        if not part.is_file() or part.stat().st_size < 1024:
            raise RuntimeError(f"{provider} returned an empty or very small file")
        with part.open("rb") as stream:
            header = stream.read(128)
        if b"ftyp" not in header:
            raise RuntimeError(f"{provider} response is not an MP4 container")
        part.replace(output)
        return output
    except Exception:
        part.unlink(missing_ok=True)
        raise

def download_saveapi(url, output, key, session):
    headers={"Authorization":f"Bearer {key}"}
    def api(endpoint, params, attempts):
        for n in range(1, attempts+1):
            try:
                r=session.get(f"{SAVEAPI}/{endpoint}",headers=headers,params=params,timeout=(20,90))
            except requests.RequestException as exc:
                if n==attempts: raise RuntimeError(f"SaveAPI {endpoint} network failure ({type(exc).__name__})") from exc
                time.sleep(min(3*2**(n-1),15)); continue
            if r.status_code in (408,429,500,502,503,504) and n<attempts:
                try: delay=int(r.headers.get("Retry-After",""))
                except ValueError: delay=min(3*2**(n-1),15)
                time.sleep(min(max(delay,1),30)); continue
            data=_json(r,f"SaveAPI {endpoint}")
            if data.get("success") is False:
                err=data.get("error") or {}
                raise RuntimeError(f"SaveAPI {endpoint}: {err.get('code','error')} {err.get('message','resolve failed')}")
            if r.headers.get("X-Credits-Remaining"):
                print(f"[SaveAPI] Credits remaining: {r.headers['X-Credits-Remaining']}",flush=True)
            return data
        raise RuntimeError(f"SaveAPI {endpoint} exhausted retries")
    print("[Downloader] Trying SaveAPI.",flush=True)
    info=api("info",{"url":url},3)
    formats=[x for x in (info.get("formats") or []) if x.get("quality")]
    def height(x):
        m=re.search(r"(\d+)",str(x.get("quality","")))
        return int(m.group(1)) if m else -1
    formats=[x for x in formats if x.get("type","video")=="video"] or formats
    eligible=[x for x in formats if 0<height(x)<=1080]
    if not eligible: raise RuntimeError("SaveAPI returned no usable video format up to 1080p")
    quality=str(max(eligible,key=height)["quality"])
    made=api("create",{"url":url,"quality":quality},1)
    link=made.get("url") or made.get("download_url")
    try: return _stream(session,link,output,"SaveAPI")
    except Exception as exc:
        if "410" not in str(exc): raise
        print("[SaveAPI] Signed URL expired; requesting one fresh URL.",flush=True)
        made=api("create",{"url":url,"quality":quality},1)
        return _stream(session,made.get("url") or made.get("download_url"),output,"SaveAPI")

def download_videodl(url, output, key, session):
    print("[Downloader] SaveAPI failed; trying VideoDL.",flush=True)
    # The provider can rate-limit the job-creation endpoint itself (HTTP 429),
    # before a worker_id exists. Retry that request using Retry-After when given,
    # otherwise bounded exponential backoff. Do not retry permanent 4xx errors.
    start_url=f"{VIDEODL}/api/start-download"
    start_headers={"X-API-Key":key,"Content-Type":"application/json"}
    start_payload={"url":url,"resolution":"1080","container":"mp4"}
    r=None
    for attempt in range(1,6):
        try:
            r=session.post(start_url,headers=start_headers,json=start_payload,timeout=(20,60))
        except requests.RequestException as exc:
            if attempt==5:
                raise RuntimeError(f"VideoDL start-download network failure after {attempt} attempts ({type(exc).__name__})") from exc
            delay=min(10*(2**(attempt-1)),90)
            print(f"[VideoDL] Start request network error; retrying in {delay}s (attempt {attempt}/5).",flush=True)
            time.sleep(delay)
            continue
        if r.status_code==429 or r.status_code in (408,500,502,503,504):
            if attempt==5:
                data=_json(r,"VideoDL")
                raise RuntimeError(f"VideoDL start-download remained unavailable after {attempt} attempts: HTTP {r.status_code}: {data.get('error_label') or data.get('error') or 'rate limited'}")
            try:
                body=r.json()
            except ValueError:
                body={}
            raw_delay=r.headers.get("Retry-After") or body.get("retry_after")
            try:
                delay=int(raw_delay) if raw_delay is not None else min(10*(2**(attempt-1)),90)
            except (TypeError,ValueError):
                delay=min(10*(2**(attempt-1)),90)
            delay=min(max(delay,5),120)
            print(f"[VideoDL] Start endpoint HTTP {r.status_code}; retrying in {delay}s (attempt {attempt}/5).",flush=True)
            time.sleep(delay)
            continue
        data=_json(r,"VideoDL")
        if r.status_code!=202 or not data.get("worker_id"):
            raise RuntimeError("VideoDL did not return an accepted worker_id")
        break
    else:
        raise RuntimeError("VideoDL start-download retries exhausted")
    worker=data["worker_id"]; deadline=time.monotonic()+45*60
    while time.monotonic()<deadline:
        r=session.get(f"{VIDEODL}/api/download-status",headers={"X-API-Key":key},
            params={"worker_id":worker},timeout=(20,45))
        if r.status_code==429:
            try: retry_data=r.json()
            except ValueError: retry_data={}
            try: wait=int(retry_data.get("retry_after",10))
            except (TypeError,ValueError): wait=10
            time.sleep(min(max(wait,2),30)); continue
        data=_json(r,"VideoDL status")
        status=str(data.get("status","")).lower()
        if status=="downloaded":
            if str(data.get("container","mp4")).lower()!="mp4":
                raise RuntimeError(f"VideoDL returned {data.get('container')} instead of MP4")
            link=data.get("download_url")
            if not link: raise RuntimeError("VideoDL completed without download_url")
            return _stream(session,link,output,"VideoDL")
        if status=="error":
            raise RuntimeError(f"VideoDL job failed: {data.get('error_label','unknown')} {data.get('error','')}")
        try: wait=int(data.get("retry_after",5))
        except (TypeError,ValueError): wait=5
        time.sleep(min(max(wait,2),20))
    raise RuntimeError("VideoDL job exceeded 45-minute wait limit")

def download_source(url, output):
    extract_video_id(url)  # Reject non-YouTube URLs before consuming provider credits.
    save_key=os.environ.get("SAVE_API_KEY","").strip()
    video_key=os.environ.get("VIDEODL_API_KEY","").strip()
    if not save_key and not video_key:
        raise RuntimeError("Both SAVE_API_KEY and VIDEODL_API_KEY are missing")
    session=requests.Session(); failures=[]
    if save_key:
        try:
            result=download_saveapi(url,output,save_key,session)
            print(f"[Downloader] SaveAPI delivered {result.stat().st_size:,} bytes.",flush=True)
            return result
        except Exception as exc:
            output.unlink(missing_ok=True); output.with_suffix(output.suffix+".part").unlink(missing_ok=True)
            failures.append(f"SaveAPI: {type(exc).__name__}: {exc}")
            print(f"[Downloader] SaveAPI failed ({type(exc).__name__}); switching provider.",flush=True)
    else: print("[Downloader] SAVE_API_KEY absent; skipping SaveAPI.",flush=True)
    if video_key:
        try:
            result=download_videodl(url,output,video_key,session)
            print(f"[Downloader] VideoDL delivered {result.stat().st_size:,} bytes.",flush=True)
            return result
        except Exception as exc:
            output.unlink(missing_ok=True); output.with_suffix(output.suffix+".part").unlink(missing_ok=True)
            failures.append(f"VideoDL: {type(exc).__name__}: {exc}")
    else: failures.append("VideoDL: VIDEODL_API_KEY missing")
    raise RuntimeError("All download providers failed. "+" | ".join(failures))

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url",required=True)
    parser.add_argument("--output",type=Path,default=Path("downloads/source-video.mp4"))
    args=parser.parse_args()
    path=download_source(args.url,args.output)
    print(f"[Downloader] Complete: {path} ({path.stat().st_size:,} bytes).",flush=True)
    return 0

if __name__=="__main__": raise SystemExit(main())
