import json, sqlite3, uuid
from datetime import datetime, timezone
from pathlib import Path
from .config import DB_PATH

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS campaigns (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, manifest_json TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
 id TEXT PRIMARY KEY, object_key TEXT NOT NULL, filename TEXT NOT NULL,
 content_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
 id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id),
 source_asset_id TEXT REFERENCES assets(id), source_url TEXT,
 status TEXT NOT NULL, stage TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0, error TEXT, result_json TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs(status, created_at);
"""

def now():
    return datetime.now(timezone.utc).isoformat()

def connect(path: Path | None = None):
    db_path = path or DB_PATH
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn

def init_db(path: Path | None = None):
    with connect(path) as conn:
        conn.executescript(SCHEMA)

def create_campaign(manifest: dict, path: Path | None = None):
    with connect(path) as conn:
        conn.execute("INSERT INTO campaigns VALUES (?, ?, ?, ?)",
                     (manifest["campaign_id"], manifest["name"], json.dumps(manifest), now()))
    return manifest["campaign_id"]

def get_campaign(campaign_id: str, path: Path | None = None):
    with connect(path) as conn:
        row = conn.execute("SELECT * FROM campaigns WHERE id=?", (campaign_id,)).fetchone()
    return dict(row) if row else None

def create_asset(asset: dict, path: Path | None = None):
    with connect(path) as conn:
        conn.execute("INSERT INTO assets VALUES (?, ?, ?, ?, ?, ?)",
                     (asset["id"], asset["object_key"], asset["filename"], asset["content_type"], asset["size_bytes"], now()))

def get_asset(asset_id: str, path: Path | None = None):
    with connect(path) as conn:
        row = conn.execute("SELECT * FROM assets WHERE id=?", (asset_id,)).fetchone()
    return dict(row) if row else None

def create_job(campaign_id: str, source_asset_id: str | None, source_url: str | None, path: Path | None = None):
    job_id = uuid.uuid4().hex
    stamp = now()
    with connect(path) as conn:
        conn.execute("INSERT INTO jobs (id,campaign_id,source_asset_id,source_url,status,stage,progress,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
                     (job_id,campaign_id,source_asset_id,source_url,"queued","queued",0,stamp,stamp))
    return job_id

def get_job(job_id: str, path: Path | None = None):
    with connect(path) as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
    if not row: return None
    item = dict(row)
    item["result"] = json.loads(item.pop("result_json")) if item.get("result_json") else None
    return item

def update_job(job_id: str, *, status: str, stage: str, progress: float, error=None, result=None, path: Path | None = None):
    with connect(path) as conn:
        conn.execute("UPDATE jobs SET status=?,stage=?,progress=?,error=?,result_json=?,updated_at=? WHERE id=?",
                     (status,stage,progress,error,json.dumps(result) if result is not None else None,now(),job_id))

def claim_next(path: Path | None = None):
    with connect(path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT id FROM jobs WHERE status='queued' ORDER BY created_at LIMIT 1").fetchone()
        if not row: return None
        job_id = row["id"]
        conn.execute("UPDATE jobs SET status='running',stage='ingesting',attempts=attempts+1,updated_at=? WHERE id=? AND status='queued'", (now(),job_id))
        return job_id
