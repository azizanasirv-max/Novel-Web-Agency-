import os, requests, pathlib
key=os.environ.get("PEXELS_API_KEY","").strip()
if not key: raise SystemExit("Missing PEXELS_API_KEY secret. Add a free Pexels API key under repository Settings > Secrets and variables > Actions.")
out=pathlib.Path("openmontage/remotion-composer/public/noire-ad"); out.mkdir(parents=True,exist_ok=True)
for i,q in enumerate([os.environ.get("STOCK_QUERY","luxury perfume bottle cinematic"),os.environ.get("DETAIL_QUERY","perfume spray macro mist")],1):
 r=requests.get("https://api.pexels.com/videos/search",headers={"Authorization":key},params={"query":q,"per_page":12,"orientation":"portrait"},timeout=45); r.raise_for_status()
 videos=r.json().get("videos",[])
 if not videos: raise SystemExit("No stock footage found for: "+q)
 chosen=None
 for v in sorted(videos,key=lambda x:x.get("width",0)*x.get("height",0),reverse=True):
  fs=sorted(v.get("video_files",[]),key=lambda x:x.get("width",0)*x.get("height",0),reverse=True)
  chosen=next((f for f in fs if f.get("file_type")=="video/mp4" and f.get("width",0)>=720),None)
  if chosen: break
 if not chosen: raise SystemExit("No suitable MP4 footage for: "+q)
 p=out/f"clip{i}.mp4"
 with requests.get(chosen["link"],stream=True,timeout=90) as d:
  d.raise_for_status()
  with p.open("wb") as f:
   for chunk in d.iter_content(1024*1024):
    if chunk:f.write(chunk)
 if p.stat().st_size<100000: raise SystemExit("Downloaded footage is unexpectedly small")
 print(f"Downloaded stock footage {i}; Pexels video ID {v['id']}; bytes={p.stat().st_size}")
