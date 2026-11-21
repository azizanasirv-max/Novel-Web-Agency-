# Universal Clipping Engine

An isolated Python service and media worker. It does not import or connect to the agency's existing Worker, D1, ImageKit, or production routes.

## Local quick start

```bash
cd clipping-engine
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn clipper.api:app --reload
```

The API uses its own SQLite database and local filesystem object store. Configure `CLIPPER_DATA_DIR` to move both outside the repository. The production S3-compatible object-store adapter and hosted Postgres adapter are not implemented yet; do not treat the local store as durable multi-instance production storage. No R2, D1, or ImageKit integration is included.

## API

- `POST /v1/campaigns` create a versioned campaign manifest.
- `POST /v1/jobs` enqueue a campaign with a source URL or previously uploaded source.
- `POST /v1/uploads` upload a source video.
- `GET /v1/jobs/{job_id}` inspect job state and results.
- `POST /v1/jobs/{job_id}/run` run a queued job synchronously (prototype execution path).
- `GET /health` health check.

The worker is deliberately conservative. It probes media with ffprobe, optionally transcribes with faster-whisper when installed/configured, scores speech windows, and falls back to audio-energy windows. It renders a vertical canvas with the complete source fitted over a blurred background; it does not center-crop away faces, HUDs, slides, or gameplay. This first implementation is a tested baseline, not a claim of production-grade diarization or perfect highlight selection.

## Run tests

```bash
pip install -r requirements-dev.txt
pytest -q
```

## Security and operational notes

- Only process media you own or are authorized to use. The URL adapter currently accepts direct HTTP(S) media URLs; it does not bypass logins, DRM, paywalls, or platform restrictions.
- Set `CLIPPER_API_TOKEN` before exposing the API publicly. Requests to mutating endpoints require Bearer authentication when configured.
- The current execution path is synchronous per-job and suitable for local tests and a single-process prototype. A continuously running queue consumer, retry scheduler, cancellation, and multi-instance coordination remain to be implemented.
- SQLite is the independent initial database. Postgres support is a later deployment adapter, not a hidden dependency on the agency database.
- GitHub Actions artifacts are temporary test outputs, not permanent video storage.
