# Strong-Moment Discovery — Milestone 1

This isolated component starts with **official YouTube Most Replayed heatmap extraction**. It does not download video, transcribe speech, rank semantic moments, correct clip boundaries, or render clips yet.

## Why this is separate
The repository already has an older clipping engine. This new component lives under `moment-engine/` and does not import or modify that code or the OpenShorts renderer.

## Extraction strategy
1. Parse YouTube's embedded `heatMarkerRenderer` records when present.
2. Fall back to the player-rendered `ytp-modern-heat-map` SVG path when embedded records are absent.
3. If neither source is present, return `status: unavailable`. Never fabricate replay data or silently substitute an estimate.
4. Convert replay markers into timestamped intensity samples and identify separated local peaks.

YouTube may change its page/player implementation, and replay data is not available for every video. The extractor reports those conditions explicitly.

## Run locally
```bash
python -m unittest discover -s moment-engine/tests -v
python moment-engine/extract_heatmap.py --video-url "https://www.youtube.com/watch?v=VIDEO_ID" --output heatmap.json
```

The live fetch uses Python's standard library only. It does not need Gemini, Whisper, a cloud AI API key, a browser automation package, or FFmpeg.

## Output
The JSON includes the video ID, extraction method, status, all heatmap markers, and ranked replay peaks. A later milestone can combine these peaks with speech/audio/visual evidence and corrected word-level boundaries.
