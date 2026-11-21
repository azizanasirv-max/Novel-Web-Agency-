import json, uuid
from pathlib import Path
from fastapi import FastAPI, HTTPException, UploadFile, File, Depends, Header, Query
from fastapi.responses import FileResponse, HTMLResponse
from . import db
from .config import API_TOKEN, MAX_UPLOAD_BYTES
from .schemas import CampaignManifest, CreateJobRequest
from .storage import LocalObjectStore
from .worker import process_job

app=FastAPI(title="Universal Clipping Engine Preview",version="0.2.1")
store=LocalObjectStore()
db.init_db()

def authorize(authorization: str | None = Header(default=None), access: str | None = Query(default=None)):
    if API_TOKEN and authorization != f"Bearer {API_TOKEN}" and access != API_TOKEN:
        raise HTTPException(401,"invalid preview access key")

@app.get("/",response_class=HTMLResponse)
def preview_app(access: str | None = Query(default=None)):
    if API_TOKEN and access != API_TOKEN:
        return HTMLResponse("<h2>Private clipping preview</h2><p>Open the exact preview URL printed by the GitHub Actions run.</p>",status_code=401)
    return HTMLResponse(PREVIEW_HTML.replace("__ACCESS_KEY__",API_TOKEN))

@app.get("/health")
def health():
    return {"ok":True,"service":"universal-clipping-engine-preview","version":"0.2.1","speaker_diarization":"disabled_no_token_required"}

@app.post("/v1/campaigns",dependencies=[Depends(authorize)])
def create_campaign(manifest: CampaignManifest):
    data=manifest.model_dump()
    try: db.create_campaign(data)
    except Exception as exc: raise HTTPException(409,f"campaign already exists or invalid: {exc}")
    return {"campaign_id":data["campaign_id"],"status":"created"}

@app.get("/v1/campaigns/{campaign_id}",dependencies=[Depends(authorize)])
def get_campaign(campaign_id: str):
    row=db.get_campaign(campaign_id)
    if not row: raise HTTPException(404,"campaign not found")
    row["manifest"]=json.loads(row.pop("manifest_json"))
    return row

@app.post("/v1/uploads",dependencies=[Depends(authorize)])
async def upload_source(file: UploadFile=File(...)):
    suffix=Path(file.filename or "source.mp4").suffix.lower()
    if suffix not in {".mp4",".mov",".mkv",".webm",".m4v",".ogv",".ogg"}:
        raise HTTPException(415,"unsupported video file extension")
    temp=Path(f"/tmp/clip-upload-{uuid.uuid4().hex}")
    size=0
    try:
        with temp.open("wb") as out:
            while chunk:=await file.read(1024*1024):
                size+=len(chunk)
                if size>MAX_UPLOAD_BYTES: raise HTTPException(413,"upload exceeds configured limit")
                out.write(chunk)
        with temp.open("rb") as stream: key,stored=store.put(stream,suffix)
    finally: temp.unlink(missing_ok=True)
    asset_id=uuid.uuid4().hex
    db.create_asset({"id":asset_id,"object_key":key,"filename":file.filename or "source.mp4",
        "content_type":file.content_type or "application/octet-stream","size_bytes":stored})
    return {"source_asset_id":asset_id,"size_bytes":stored}

@app.post("/v1/jobs",dependencies=[Depends(authorize)])
def create_job(request: CreateJobRequest):
    campaign=db.get_campaign(request.campaign_id)
    if not campaign: raise HTTPException(404,"campaign not found")
    if bool(request.source_url)==bool(request.source_asset_id): raise HTTPException(422,"provide exactly one of source_url or source_asset_id")
    if request.source_asset_id and not db.get_asset(request.source_asset_id): raise HTTPException(404,"source asset not found")
    if not json.loads(campaign["manifest_json"]).get("source_rights_confirmed"): raise HTTPException(400,"campaign must confirm source rights")
    job_id=db.create_job(request.campaign_id,request.source_asset_id,str(request.source_url) if request.source_url else None)
    return {"job_id":job_id,"status":"queued"}

@app.get("/v1/jobs/{job_id}",dependencies=[Depends(authorize)])
def get_job(job_id: str):
    job=db.get_job(job_id)
    if not job: raise HTTPException(404,"job not found")
    return job

@app.post("/v1/jobs/{job_id}/run",dependencies=[Depends(authorize)])
def run_job(job_id: str):
    job=db.get_job(job_id)
    if not job: raise HTTPException(404,"job not found")
    if job["status"] not in {"queued","failed"}: raise HTTPException(409,"job is not runnable")
    result=process_job(job_id)
    return {"job_id":job_id,"status":"completed","result":result}

@app.get("/v1/clips/{object_key}")
def get_clip(object_key: str, access: str | None = Query(default=None)):
    if API_TOKEN and access != API_TOKEN: raise HTTPException(401,"invalid preview access key")
    try: path=store.path(object_key)
    except ValueError: raise HTTPException(400,"invalid object key")
    if not path.is_file(): raise HTTPException(404,"clip not found")
    return FileResponse(path,media_type="video/mp4",filename=path.name)

PREVIEW_HTML = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Novel Clipper — Unified Engine Preview</title>
<style>
:root{color-scheme:dark;--bg:#090d18;--panel:#111a2b;--line:#27354b;--muted:#9eacc1;--accent:#8b9cff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 20% 0,#1b2b4b 0,transparent 45%),var(--bg);color:#f4f7ff;font:15px Inter,system-ui,sans-serif}
main{max-width:1080px;margin:0 auto;padding:34px 20px 80px}.eyebrow{color:#9eafff;font-size:12px;font-weight:800;letter-spacing:.15em;text-transform:uppercase}
h1{font-size:clamp(32px,6vw,54px);letter-spacing:-.04em;margin:10px 0}p{color:var(--muted);line-height:1.6}.panel{background:#111a2beF;border:1px solid var(--line);border-radius:20px;padding:22px;margin-top:22px;box-shadow:0 18px 60px #0005}
label{display:block;font-weight:700;margin:14px 0 8px}input,select{width:100%;background:#0a1220;color:white;border:1px solid #34445e;border-radius:10px;padding:13px;font:inherit}
button{border:0;border-radius:11px;padding:13px 18px;background:var(--accent);color:#0a1020;font-weight:800;font-size:14px;cursor:pointer}button.secondary{background:#263750;color:#e7edff}button:disabled{opacity:.5;cursor:wait}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}.check{display:flex;align-items:flex-start;gap:10px;color:#cbd5e6;font-size:13px}.check input{width:auto;margin-top:3px}
.note{font-size:12px;color:#9eacc1}.status{margin-top:18px;padding:13px;background:#0b1423;border:1px solid var(--line);border-radius:10px;white-space:pre-wrap}
.progress{height:7px;background:#25344a;border-radius:9px;overflow:hidden;margin-top:10px}.bar{height:100%;width:0;background:linear-gradient(90deg,#7c8cff,#63d5b0);transition:width .4s}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-top:18px}.clip{border:1px solid var(--line);border-radius:14px;padding:12px;background:#0b1423}.clip video{width:100%;aspect-ratio:9/16;background:#000;border-radius:9px}.clip h3{font-size:14px}
footer{margin-top:26px;font-size:12px;color:#7f90aa}
</style></head><body><main>
<div class="eyebrow">Novel Web Agency · Clipping Lab</div><h1>Unified Clipping Engine</h1>
<p>Submit a public video URL. The isolated clipping engine ingests it, finds candidate moments, renders vertical clips and returns playable previews.</p>
<div class="panel">
<div class="eyebrow">01 / Source video</div>
<label for="source">Direct public video URL</label>
<input id="source" type="url" value="https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4" placeholder="https://.../video.mp4">
<div class="actions"><button class="secondary" id="sample">Use 9:56 test film</button></div>
<p class="note">Test source: Big Buck Bunny (Blender Foundation), 9 min 56 sec, CC BY 3.0. Credit: © copyright 2008, Blender Foundation / www.bigbuckbunny.org. <a href="https://peach.blender.org/about/" target="_blank" rel="noreferrer">License details</a>.</p>
<label for="count">Number of clips</label><select id="count"><option value="2">2 clips</option><option value="3" selected>3 clips</option><option value="5">5 clips</option></select>
<label for="theme">Caption style</label><select id="theme"><option value="bold_pop">Bold Pop</option><option value="minimal">Minimal</option><option value="podcast">Podcast</option><option value="gaming">Gaming</option><option value="clean">Clean</option></select>
<label class="check"><input id="rights" type="checkbox" checked><span>I confirm I have permission to process this source, or it is available under the stated reuse license. I will preserve required attribution.</span></label>
<div class="actions"><button id="render">Render test clips</button></div>
<div class="status" id="status">Ready. Choose a video URL and start the render.</div><div class="progress"><div class="bar" id="bar"></div></div>
</div>
<div class="panel"><div class="eyebrow">02 / Rendered previews</div><h2>Your clips</h2><div id="clips" class="grid"><p>Rendered clips will appear here with playback and download controls.</p></div></div>
<footer>Temporary Cloudflare Tunnel preview. Jobs and generated media live on the temporary GitHub Actions runner during this session; download finished clips before the preview session expires. No ImageKit, D1, R2 or Hugging Face credentials are used.</footer>
</main>
<script>
const key="__ACCESS_KEY__",headers={"Content-Type":"application/json","Authorization":"Bearer "+key};
const $=id=>document.getElementById(id),status=(s,p)=>{$("status").textContent=s;if(p!==undefined)$("bar").style.width=p+"%"};
$("sample").onclick=()=>{$("source").value="https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4";status("Test video selected: Big Buck Bunny · 9:56 · CC BY 3.0",0)};
$("render").onclick=async()=>{
 if(!$("rights").checked){status("Please confirm source permission before rendering.");return}
 const url=$("source").value.trim();if(!url){status("Enter a public video URL.");return}
 $("render").disabled=true;$("clips").innerHTML="";
 try{
  const id="preview-"+Date.now().toString(36);
  const manifest={campaign_id:id,name:"Clipping Lab Test",source_rights_confirmed:true,niche:"general",aspect_ratio:"9:16",width:720,height:1280,min_clip_seconds:18,max_clip_seconds:42,output_count:Number($("count").value),caption_style:"basic",caption_theme:$("theme").value,caption_position:"bottom",speaker_labels:false,speaker_identification:false,visual_analysis:true,composition:"auto",vision_sample_interval:2,vision_max_samples:120};
  let r=await fetch("/v1/campaigns",{method:"POST",headers,body:JSON.stringify(manifest)});if(!r.ok)throw Error(await r.text());
  r=await fetch("/v1/jobs",{method:"POST",headers,body:JSON.stringify({campaign_id:id,source_url:url})});if(!r.ok)throw Error(await r.text());
  const job=await r.json();status("Job queued. Starting download and media analysis…",5);
  const runPromise=fetch("/v1/jobs/"+job.job_id+"/run",{method:"POST",headers});
  let done=false;
  while(!done){
   await new Promise(resolve=>setTimeout(resolve,2500));
   const check=await fetch("/v1/jobs/"+job.job_id,{headers:{Authorization:"Bearer "+key}});
   if(!check.ok)throw Error(await check.text());
   const data=await check.json();const pct=Math.max(5,Math.round((data.progress||0)*100));
   status("Stage: "+data.stage+" · "+data.status+" · "+pct+"%",pct);
   if(data.status==="completed"){
    done=true;const result=data.result;status("Completed · "+result.clips.length+" clips rendered · "+result.selection_method,100);
    $("clips").innerHTML=result.clips.map((clip,i)=>{const src="/v1/clips/"+encodeURIComponent(clip.object_key)+"?access="+encodeURIComponent(key);return '<div class="clip"><video controls playsinline preload="metadata" src="'+src+'"></video><h3>Clip '+(i+1)+' · '+Math.round(clip.end-clip.start)+' sec</h3><p class="note">Score '+clip.score.toFixed(2)+' · '+(clip.composition.mode||clip.composition)+'</p><a href="'+src+'" download="novel-clip-'+(i+1)+'.mp4">Download MP4</a></div>'}).join("");
    if(result.warning)status($("status").textContent+"\\n"+result.warning,100);
   }else if(data.status==="failed"){done=true;throw Error(data.error||"Rendering failed")}
  }
  const runResponse=await runPromise;if(!runResponse.ok)throw Error(await runResponse.text());
 }catch(e){status("Render error: "+e.message);console.error(e)}
 finally{$("render").disabled=false}
};
</script></body></html>"""
