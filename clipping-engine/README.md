# Universal Clipping Engine

An isolated Python service and media worker. It does not import or connect to the agency's existing Worker, D1, ImageKit, or production routes.

## Local quick start

```bash
cd clipping-engine
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn clipper.api:app --reload
```

The API uses its own SQLite database and local filesystem object store by default. Configure `CLIPPER_DATA_DIR` to move both outside the repository. For production, configure an S3-compatible bucket (for example, a Supabase Storage S3 endpoint) through `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`. No R2, D1, or ImageKit integration is included.

## API

- `POST /v1/campaigns` create a versioned campaign manifest.
- `POST /v1/jobs` enqueue a campaign with a source URL or previously uploaded source.
- `POST /v1/uploads` upload a source video.
- `GET /v1/jobs/{job_id}` inspect job state and results.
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
- The in-process worker is suitable for local tests and a single-process prototype. Multi-instance production deployment needs a dedicated worker process and a shared transactional database/object store.
- SQLite is the independent initial database. Postgres support is a later deployment adapter, not a hidden dependency on the agency database.
- GitHub Actions artifacts are temporary test outputs, not permanent video storage.
