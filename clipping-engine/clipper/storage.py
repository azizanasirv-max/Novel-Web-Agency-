from pathlib import Path
import uuid, os
from .config import OBJECT_DIR

class LocalObjectStore:
    """Development object store. Production deployments should configure a private S3-compatible bucket."""
    def __init__(self, root: Path | None = None):
        self.root = root or OBJECT_DIR
        self.root.mkdir(parents=True, exist_ok=True)
    def put(self, source, suffix: str = "") -> tuple[str, int]:
        key = f"{uuid.uuid4().hex}{suffix}"
        target = self.root / key
        size = 0
        with target.open("wb") as out:
            while chunk := source.read(1024 * 1024):
                size += len(chunk)
                out.write(chunk)
        return key, size
    def path(self, key: str) -> Path:
        candidate = (self.root / key).resolve()
        if candidate.parent != self.root.resolve():
            raise ValueError("invalid object key")
        return candidate
    def open(self, key: str, mode="rb"):
        return self.path(key).open(mode)
