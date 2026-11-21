import json, uuid
from pathlib import Path
from fastapi import FastAPI, HTTPException, UploadFile, File, Depends, Header
from fastapi.responses import FileResponse
from . import db
from .config import API_TOKEN, MAX_UPLOAD_BYTES
from .schemas import CampaignManifest, CreateJobRequest
from .storage import LocalObjectStore
from .worker import process_job

app=FastAPI(title="Universal Clipping Engine API",version="0.1.0")
store=LocalObjectStore()
db.init_db()

def authorize(authorization: str | None = Header(default=None)):
    if API_TOKEN and authorization != f"Bearer {API_TOKEN}":
        raise HTTPException(401,"invalid bearer token")

@app.get("/health")
def health():
    return {"ok":True,"service":"universal-clipping-engine","version":"0.1.0"}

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
    if suffix not in {".mp4",".mov",".mkv",".webm",".m4v"}:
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
    finally:
        temp.unlink(missing_ok=True)
    asset_id=uuid.uuid4().hex
    db.create_asset({"id":asset_id,"object_key":key,"filename":file.filename or "source.mp4",
                     "content_type":file.content_type or "application/octet-stream","size_bytes":stored})
    return {"source_asset_id":asset_id,"size_bytes":stored}

@app.post("/v1/jobs",dependencies=[Depends(authorize)])
def create_job(request: CreateJobRequest):
    campaign=db.get_campaign(request.campaign_id)
    if not campaign: raise HTTPException(404,"campaign not found")
    if bool(request.source_url)==bool(request.source_asset_id):
        raise HTTPException(422,"provide exactly one of source_url or source_asset_id")
    if request.source_asset_id and not db.get_asset(request.source_asset_id):
        raise HTTPException(404,"source asset not found")
    if not json.loads(campaign["manifest_json"]).get("source_rights_confirmed"):
        raise HTTPException(400,"campaign must confirm source rights before processing")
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

@app.get("/v1/clips/{object_key}",dependencies=[Depends(authorize)])
def get_clip(object_key: str):
    try: path=store.path(object_key)
    except ValueError: raise HTTPException(400,"invalid object key")
    if not path.is_file(): raise HTTPException(404,"clip not found")
    return FileResponse(path,media_type="video/mp4",filename=path.name)
