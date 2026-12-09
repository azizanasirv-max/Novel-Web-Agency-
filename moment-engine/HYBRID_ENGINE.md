# Hybrid Moment Boundary & Quality Engine

This is a standalone experiment. It does not modify the discovery stage, the OpenShorts renderer, or the production pipeline.

## Inputs
- `moment-discovery-result.json`: existing candidate timestamps and semantic/replay scores.
- `moment-transcript.json`: existing Whisper word timestamps and punctuation. No transcription is repeated.
- Cached source MP4: used only by FFmpeg `silencedetect` to obtain acoustic pause edges.

## Processing
1. Reuse the deterministic sentence-boundary repair in `non_ai_boundary_reasoner.py`.
2. Use FFmpeg silence edges as corroborating evidence near proposed opening/ending boundaries. Audio evidence never moves timestamps; output times remain aligned to transcript word/sentence timing.
3. Combine the existing semantic/replay score with a bounded boundary-validation adjustment and optional acoustic corroboration.
4. Select up to five passing, non-overlapping candidates. If fewer than five pass, return fewer rather than inventing clips.

## Run
```bash
python moment-engine/hybrid_moment_engine.py \
  --discovery moment-discovery-result.json \
  --transcript moment-transcript.json \
  --audio source-video.mp4 \
  --top-k 5 \
  --output hybrid-moment-results.json
```

Requires FFmpeg. No AI API, new model download, or second transcription pass is used. This is a boundary/selection baseline; it does not claim to understand vocal emotion or independently judge virality.
