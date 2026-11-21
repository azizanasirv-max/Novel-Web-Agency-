from pathlib import Path
import os

DATA_DIR = Path(os.getenv("CLIPPER_DATA_DIR", ".clipper-data")).resolve()
DB_PATH = Path(os.getenv("CLIPPER_DB_PATH", str(DATA_DIR / "clipper.sqlite3")))
OBJECT_DIR = Path(os.getenv("CLIPPER_OBJECT_DIR", str(DATA_DIR / "objects")))
WORK_DIR = Path(os.getenv("CLIPPER_WORK_DIR", str(DATA_DIR / "work")))
API_TOKEN = os.getenv("CLIPPER_API_TOKEN", "")
MAX_UPLOAD_BYTES = int(os.getenv("CLIPPER_MAX_UPLOAD_BYTES", str(2 * 1024 * 1024 * 1024)))
WORKER_CONCURRENCY = max(1, int(os.getenv("CLIPPER_WORKER_CONCURRENCY", "1")))
