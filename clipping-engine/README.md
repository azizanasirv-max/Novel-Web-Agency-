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

Analysis and rendering now include semantic hook/context/payoff scoring from ASR transcript windows; optional pyannote speaker diarization; optional OpenCV sampled scene-cut detection, face tracking and OCR edge-text/HUD protection; adaptive fit, active-speaker, split-screen and picture-in-picture compositions; and word-timed ASS karaoke captions with bold_pop, minimal, podcast, gaming and clean themes. Install optional modules with pip install -e .[asr,vision,diarization]. Pyannote requires a Hugging Face token and access to its gated model. OpenCV/Tesseract and ASR are optional. Face tracks are not biometric identities. Visual analysis is sampled and heuristic, not a guarantee of correct speaker mapping or HUD preservation. Review rendered clips before publishing. Auto split-screen is only selected when two face tracks are sufficiently confident and no OCR-protected regions were detected.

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


## Temporary Cloudflare Tunnel preview

The `Clipping Preview Tunnel` workflow runs this isolated FastAPI app on a GitHub Actions runner and exposes it through a temporary Cloudflare Quick Tunnel. The workflow prints a private preview URL containing a random access key in its run summary. Keep the workflow running while using the app; the tunnel is temporary (45-minute maximum), and generated files are stored on the ephemeral runner. Download rendered MP4 files before the workflow ends. A one-day Actions artifact is uploaded as a fallback.

The preview page includes a prefilled 9:56 Big Buck Bunny test source from Wikimedia Commons. It is licensed CC BY 3.0; attribution is required: `(c) copyright Blender Foundation | www.bigbuckbunny.org`. Source page: https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_medium.ogv . License: https://creativecommons.org/licenses/by/3.0/ .

The preview uses CPU inference with the public faster-whisper tiny model (no Hugging Face token required), OpenCV/Tesseract where available, FFmpeg and the existing unified renderer. Gated pyannote diarization has been removed. Speaker identification is disabled in this test profile; no HF_TOKEN or HUGGINGFACE_TOKEN is needed or read.

No ImageKit, D1, R2, Cloudflare Stream, or main-application backend is used. The tunnel exposes the test runner only; it is not a permanent hosted deployment or permanent media library.
