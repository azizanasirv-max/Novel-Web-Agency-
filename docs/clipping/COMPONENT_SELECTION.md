# Clipping Engine — Exact Component Selection & Visual-Quality Architecture

**Target branch:** `clipping` only  
**Repository:** `azizanasirv-max/Novel-Web-Agency-`  
**Isolation:** do not modify `main` or `YouTube`; do not merge or deploy from this branch without explicit approval.

## 1. Product goal

A single, campaign-driven clipping engine that can process many unrelated Content Rewards campaigns and long-form videos. The niche is metadata and campaign configuration, not a separate code path. The same engine must handle podcast/interview, gaming/streaming, sports, business/education, entertainment, tutorials and mixed-format content.

The quality priority is visual integrity:
- Never blindly center-crop a 16:9 source into 9:16.
- Never place subtitles over a speaker's face, game HUD, score, player, important demonstration or other focal visual.
- Never switch the crop to a different speaker merely because a face detector saw a face.
- Never crop gameplay or screen-share context into an unusable close-up.
- Prefer an intentional split-screen, picture-in-picture, background-fill, or original landscape frame over destructive reframing.
- Every crop/layout decision must be previewable and accompanied by a machine-readable layout timeline and QC report.

“Perfect” cannot be guaranteed by any model. We will use conservative layout selection, confidence thresholds, safe fallbacks and golden-set human review rather than claiming flawless automated edits.

## 2. Recommended component stack (selective modules, not whole-app cloning)

The following is the initial preferred stack. Before shipping, pin immutable upstream commits, run dependency/license scans (including model weights, fonts, codecs and datasets), and record a THIRD_PARTY_NOTICES inventory. A repository's code license does not automatically license its pretrained weights.

### A. Media ingest, probing and render

| Component | Role | Decision |
|---|---|---|
| FFmpeg + ffprobe — https://ffmpeg.org/ | Decode, probe, frame/audio extraction, accurate trim, crop/scale/pad, compositing, audio mix, encode, thumbnails and final validation | Mandatory rendering foundation. Build/license configuration must be recorded; LGPL/GPL status depends on build and linked codecs. |
| PyAV — https://github.com/PyAV-Org/PyAV | Python timestamp-aware media access when FFmpeg CLI is insufficient | Optional; pin version compatible with faster-whisper. |
| yt-dlp — https://github.com/yt-dlp/yt-dlp | Optional adapter for public/authorized URLs | Not used to bypass access controls, DRM, private/login restrictions or platform terms. |
| Streamlink — https://github.com/streamlink/streamlink | Optional live stream ingest for supported sources | Only where the user has rights and platform rules permit capture. |
| TwitchDownloader — https://github.com/lay295/TwitchDownloader | Optional Twitch VOD/chat ingest and chat overlay data | Gaming/streaming adapter only; audit current license and Twitch rules before enabling. |

### B. Speech transcription, word alignment and speaker turns

| Component | Role | Decision |
|---|---|---|
| faster-whisper — https://github.com/SYSTRAN/faster-whisper | Primary local ASR, multilingual transcription and timestamped segments | Mandatory baseline; MIT code. Model size/device configurable; CPU int8 fallback, GPU preferred. |
| WhisperX — https://github.com/m-bain/whisperX | Word-level forced alignment and optional diarization integration | Use as alignment orchestration where needed; BSD-2-Clause. It is not a replacement for testing transcript correctness. |
| pyannote.audio — https://github.com/pyannote/pyannote-audio | Speaker diarization: who spoke when, including overlapping turns | Optional/strongly recommended for multi-speaker podcasts. Model weights may be gated and have separate terms/CC BY attribution; require user-configured token and accepted model terms. |
| Silero VAD — https://github.com/snakers4/silero-vad | Voice activity detection, silence boundaries and speech segmentation | Recommended lightweight preprocessing. |
| LR-ASD — https://github.com/Junhua-Liao/LR-ASD | Audio-visual active-speaker detection: which visible person appears to be speaking at a time | Podcast/interview speaker-to-face association candidate. Validate model/AVA dataset attribution and license; do not infer real-world identity. |

Use diarization to label anonymous turns (speaker_0, speaker_1). Use LR-ASD/lip-motion evidence plus face tracks to map a voice turn to an on-screen face. If confidence is low, retain a two-person/wide shot; do not guess.

### C. Face, person and object detection/tracking

| Component | Role | Decision |
|---|---|---|
| MediaPipe Tasks Vision — https://github.com/google-ai-edge/mediapipe | Fast face detection, face landmarks and pose/person cues | Primary lightweight face/landmark path; Apache-2.0 code/models subject to exact asset audit. |
| OpenCV — https://github.com/opencv/opencv | Image operations, optical flow, tracking utilities, YuNet face detection integration | Mandatory CV utility layer; use pinned model files with their own license records. |
| ByteTrack — https://github.com/FoundationVision/ByteTrack | Stable multi-object track IDs across frames | Candidate tracker for people/objects; verify current repository and model/detector licensing before adoption. |
| SAM 2 — https://github.com/facebookresearch/sam2 | Promptable video object segmentation/masks | Optional high-cost segmentation tool for selected difficult shots, not every frame. Code Apache-2.0; audit checkpoint/weight terms and hardware needs. |
| CoTracker — https://github.com/facebookresearch/co-tracker | Point tracking across frames | Optional specialist for tracking a subject/region when detector boxes jitter. |

Do not use face recognition/biometric identity matching as a default. We only need anonymous face tracks and active-speaker association within a single video. Avoid Ultralytics/YOLO and AGPL/unclear-weight dependencies in the default proprietary path unless a separate license review approves the exact code and model weights.

### D. Scene understanding, gaming event detection and OCR

| Component | Role | Decision |
|---|---|---|
| PySceneDetect — https://github.com/Breakthrough/PySceneDetect | Shot/scene boundaries and transition detection | Mandatory scene-boundary signal; BSD-3-Clause. |
| PaddleOCR — https://github.com/PaddlePaddle/PaddleOCR | OCR for game HUD, scoreboards, chat, lower-thirds, slides, on-screen labels and subtitles | Recommended OCR engine; confirm chosen model weights and language packs. |
| TransNetV2 — https://github.com/soCzech/TransNetV2 | Learned shot-boundary detection | Optional benchmark against PySceneDetect; avoid duplicate scene detectors in production unless measured gain. |
| YAMNet — https://github.com/tensorflow/models/tree/master/research/audioset/yamnet | Audio event classes such as laughter, screams, cheering, explosions and other non-speech events | Gaming/entertainment signal; use as an auxiliary feature, never as the sole highlight selector. |
| VLM adapter (provider-agnostic) | Describe sampled frames and evaluate visual context, action, game state and scene relevance | Use sparse frame samples and structured outputs; keep provider swappable and cache results. |

Gaming-specific rule: gameplay is the primary visual. Do not apply speaker face-follow crop to full-screen game footage. Detect game window/HUD/score/chat regions and preserve them. Use facecam-plus-gameplay split layout only when a facecam exists and the campaign/source composition benefits from it. For action highlights, combine transcript context, game audio events, scene changes, motion/visual change and (where available) authorized Twitch chat spikes. Keep full-frame 16:9 or blurred-background vertical layout if a 9:16 crop would destroy critical game context.

### E. Caption typography and subtitle composition

| Component | Role | Decision |
|---|---|---|
| libass + FFmpeg subtitles filter — https://github.com/libass/libass | ASS subtitle rendering with positioning, outlines, shadows, line wrapping and animation | Preferred subtitle renderer; verify FFmpeg build includes libass. |
| Pango/Cairo (optional) — https://github.com/GNOME/pango | Complex text layout/rasterization if custom graphics need it | Optional; do not duplicate libass for ordinary timed captions. |
| Noto Sans / Noto Sans Display — https://fonts.google.com/noto | Broad multilingual font coverage | Preferred default; bundle exact font files and SIL OFL notices. |
| Inter — https://rsms.me/inter/ | Clean UI/editorial font | Optional Latin-script display font; bundle SIL OFL notice. |

Typography rules:
- Build captions from word-aligned transcript, then group by phrase/punctuation and reading speed—not one word per frame.
- 1–2 lines maximum by default, with configurable character/word limits.
- Use consistent hierarchy, strong contrast, outline/shadow or controlled backing, and platform-safe margins.
- Maintain a reserved caption zone that is computed from detected face boxes and protected visual regions.
- If no safe caption zone exists, use a designed lower-third panel, side panel, or background canvas instead of covering the face/game UI.
- Never scale subtitle font to dominate the video; test at actual phone display size.
- Support campaign font/color/word-highlight rules through a campaign style manifest.

### F. Highlight intelligence and clip ranking

Build our own provider-neutral highlight service rather than clone a niche-specific clipping app:
1. Transcript candidate generation using semantic windows and sentence/turn boundaries.
2. LLM scoring with structured JSON: hook, context, payoff, completeness, campaign fit, proposed start/end word IDs, and explanation.
3. Deterministic local features: speech energy, laughter/scream, silence, scene changes, OCR/game event changes, speaker turn and duplicate/overlap penalty.
4. Resolve model-selected word IDs to the actual aligned timestamps; never trust generated free-form timestamp arithmetic.
5. Add source-context padding and ensure clips do not start/end mid-word or mid-action.
6. Rank candidates, suppress near-duplicates, and generate configurable number of clips per campaign.

LLM scores are editorial suggestions, not a promise of virality. Keep the selection provider swappable; no hard-coded OpenAI/Gemini/Anthropic requirement.

## 3. Niche profiles are layout policies, not separate engines

### Podcast / interviews
- faster-whisper + WhisperX word alignment.
- pyannote speaker diarization.
- MediaPipe/OpenCV face tracks.
- LR-ASD active speaker mapping (voice ↔ visible face).
- PySceneDetect shot boundaries.
- Render active-speaker single-person crop only when diarization, face track and active-speaker confidence agree.
- When both speakers matter or mapping is uncertain: two-person split, wide original, or picture-in-picture. Never guess and crop the wrong person.

### Gaming / Twitch / Kick
- FFmpeg + optional Streamlink/TwitchDownloader authorized ingest.
- faster-whisper for commentary; YAMNet for laughter/screams/action audio cues.
- PySceneDetect for scene changes.
- PaddleOCR for HUD, scoreboard, chat and game text.
- Motion/visual change and optional VLM scene description for action moments.
- MediaPipe only for optional facecam region, not the gameplay crop.
- Keep gameplay full-frame; use vertical background fill, gameplay-plus-facecam layout, or a deliberate region crop only if HUD and action remain visible.

### Sports
- FFmpeg, PySceneDetect, PaddleOCR for score/time overlays.
- Motion/event cues and optional VLM descriptions.
- Keep the ball/player/action and scoreboard in protected regions; use landscape or fit-on-canvas when a vertical crop would lose play context.

### Business, education and tutorials
- faster-whisper + WhisperX; optional pyannote for multiple speakers.
- OCR for slides, code, product UI and diagrams.
- MediaPipe for speaker/hand/pose region; scene detection for slide/camera changes.
- Use presenter + slide/screen split layouts. Do not cover code, slides or demonstrations with captions.

### General entertainment / reaction
- ASR + diarization + VAD + YAMNet.
- Face/person tracking and active speaker mapping only when relevant.
- VLM descriptions and scene cuts as context signals.
- Prefer multi-person, group or original framing when several people react simultaneously.

## 4. The critical visual layout engine (must be built in-house)

Do not simply crop around the largest detected face. Build a time-varying layout planner with the following pipeline:

1. **Analyze frames:** sample at adaptive intervals and around scene cuts; detect faces, people, game UI, text, slides, screen-share regions and motion.
2. **Track objects:** associate detections across frames and smooth tracks; maintain confidence and missing-detection gaps.
3. **Map speakers:** align diarization turns with active-speaker/lip-motion evidence and face tracks. Keep anonymous speaker IDs.
4. **Create protected regions:** face/head/shoulders, game HUD/score/chat, slides/code, ball/player/action, logos and campaign-required visual elements.
5. **Choose layout:** original landscape, fit + blurred background, active speaker crop, two-person split, streamer + gameplay, screen-share + presenter, picture-in-picture, or segmented object-follow.
6. **Plan crop over time:** enforce safe margins and aspect-ratio constraints; smooth camera motion; add hysteresis so crop does not jump between faces; freeze or fall back to wider layout if confidence drops.
7. **Place captions:** optimize caption box against protected regions over the entire phrase interval, not a single frame. Use safe zones and collision scoring.
8. **Preview and validate:** render low-resolution contact sheets and overlay debug boxes/tracks/layout timeline before final encode.
9. **Fallback:** if face tracking, speaker mapping, OCR or scene understanding is uncertain, preserve more of the original frame. A wider but correct frame is preferable to a close crop that cuts off a face or gameplay.

Required tests: face near left/right edge; head close to top; two people crossing; shot changes; occluded face; rapid camera movement; streamer with tiny facecam; multiple game HUD regions; small text; vertical source; 4K landscape; screen share; captions competing with face/game HUD; variable frame rate.

## 5. Existing repository integration findings

Current branch inspection found:
- `src/backend/media.ts` is ImageKit-backed and currently only accepts JPEG/PNG/WebP/AVIF images up to 5 MB. It cannot yet accept long-form video or generated MP4 clips.
- Existing ImageKit credentials/status and D1 media metadata are already present. Extend only after verifying the actual ImageKit plan's video size, transformation and bandwidth limits.
- Current `.github/workflows/cloud-clipper-download.yml` and `.github/scripts/run_ai_clipper.py` are a legacy prototype: MeTube/direct URL download, a pinned AI-Youtube-Shorts-Generator checkout, and transcript keyword heuristic scoring. They are not the target engine. Keep them untouched until a replacement workflow has tests.
- Existing app is Cloudflare Workers/Hono + D1. Build a dedicated clipping backend/API namespace and D1 tables on `clipping`; never modify production Worker/DB/deploy settings.
- Never use Cloudflare R2. GitHub Actions artifacts are temporary transfer/debug storage only, with explicit short retention. Permanent video binaries go to the existing ImageKit integration if plan limits fit; otherwise evaluate Supabase Storage. D1 stores metadata only.

## 6. App-to-GitHub-to-gallery data flow

1. User sends campaign brief/link in chat and chooses the authorized source video in the app's media library (or uploads it through a new video-capable upload flow).
2. App stores a normalized, versioned campaign manifest and creates campaign/job/source records in isolated D1 tables.
3. App creates a short-lived signed source URL or scoped download token; no permanent provider key is put in workflow inputs.
4. App dispatches a dedicated `.github/workflows/clipping-render.yml` workflow with campaign_id, job_id, manifest version and source reference.
5. Runner downloads source, verifies checksum/metadata, runs analysis and rendering, and writes structured progress.
6. Worker uploads outputs directly to a signed app import endpoint/provider URL. GitHub artifact is only a short-retention fallback package.
7. App verifies checksums, imports MP4s/thumbnails/subtitles/QC JSON into permanent storage and records metadata.
8. Gallery displays private drafts; user reviews and approves. Social publishing APIs are a later phase, each with platform-specific OAuth, scopes and review.

## 7. GitHub Actions capacity and scale

- The workflow is a dispatcher/worker, not a permanent media host.
- Campaign queue supports many campaigns with bounded concurrency, fair scheduling, retries, cancellation, idempotency, per-campaign output quotas and resumable stages.
- Avoid one job per clip when it duplicates model downloads; batch source analysis, cache model/transcript results, then fan out render tasks.
- GitHub-hosted runners have finite CPU/RAM/disk/time and no guaranteed GPU. Benchmark real processing time and model footprint. Heavy GPU visual analysis may require a separately managed worker later; GitHub Actions still orchestrates it.
- Store model cache outside git; do not commit videos, checkpoints, model weights or artifacts.
- Use per-job temporary directories and cleanup traps; redact secrets and validate URLs against SSRF.

## 8. License and supply-chain gates

Before cloning or copying code:
- Pin upstream repository commit SHA and exact version.
- Capture root license plus all nested/submodule licenses.
- Audit Python/npm/system dependencies and FFmpeg codec build configuration.
- Audit model weights, tokenizer, font, dataset and attribution terms separately.
- Avoid AGPL/GPL components in proprietary runtime unless explicitly approved; FFmpeg may be run as a separate executable with a reviewed LGPL build.
- Produce SPDX/CycloneDX SBOM and THIRD_PARTY_NOTICES.
- Do not vendor entire end-to-end applications. Implement adapters around components and keep a small, testable interface per stage.

## 9. Delivery milestones and acceptance criteria

### Milestone 0 — Source/license audit
Pin candidate SHAs; audit direct/transitive dependencies and model/font/codec terms. Confirm no AGPL contamination of the default app. No cloning into production code yet.

### Milestone 1 — Visual-analysis benchmark
Build a fixed golden dataset with authorized podcast, two-person interview, streamer+gameplay, gameplay-only, sports, screen-share/tutorial and multi-person entertainment samples. Produce annotated frame contact sheets, face/object tracks, protected regions, OCR, speaker map and crop/layout timelines. Acceptance: zero critical face/HUD/slide cutoffs in approved test cases; uncertain cases must fall back to wider layout.

### Milestone 2 — Core media and speech
FFmpeg/ffprobe, faster-whisper, WhisperX alignment, VAD and scene detection. Cache transcripts and scene metadata by source checksum + model/version.

### Milestone 3 — Visual intelligence
MediaPipe/OpenCV, LR-ASD, optional SAM2/ByteTrack, PaddleOCR, YAMNet. Add niche-independent visual feature schema.

### Milestone 4 — Highlight ranking and layout planner
Provider-neutral LLM interface + deterministic scoring; multi-layout timeline; caption collision avoidance.

### Milestone 5 — Render, typography and QC
libass captions, FFmpeg profiles, audio normalization, thumbnail, codec/duration checks, visual contact-sheet checks and machine-readable QC.

### Milestone 6 — Multi-campaign orchestration and app gallery
Campaign/job queue, GitHub dispatch, callbacks, short-retention artifact fallback, direct signed import into permanent storage, campaign isolation tests.

### Milestone 7 — Social integrations
TikTok/Instagram/YouTube OAuth and draft/publish only after platform approvals; user review/approval remains required.

## 10. Non-negotiable branch rule

All implementation and documentation commits go to `clipping` only. Do not use `main` as a working branch. Do not read/copy/merge `YouTube` branch work. Never deploy, merge, or alter production from this workstream without explicit user approval.
