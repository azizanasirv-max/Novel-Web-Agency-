# Universal Clipping Engine — Implementation Plan

## Mission

Build a campaign-driven, niche-independent clipping engine for Novel Web Agency. A user supplies a campaign brief and an authorized source video or stream; the system automatically analyzes the material, selects strong moments, edits and renders short-form clips, checks campaign requirements, and returns finished MP4 artifacts.

The engine must support podcasts, interviews, livestreams, gaming, sports commentary, business, education, entertainment, and other source categories without hard-coded niche workflows.

## Repository and isolation rules

- Repository: `azizanasirv-max/Novel-Web-Agency-`.
- Work branch: `clipping`, created directly from `main`.
- Keep all clipping implementation, dependencies, workflows, tests, and documentation on `clipping`.
- Do not base this branch on `YouTube`; do not merge, cherry-pick, or copy YouTube-branch work into it.
- Do not change `main`, production configuration, production Worker, production database, production routes, or production deployment workflows.
- Do not merge `clipping` into `main` unless the user explicitly authorizes that later.
- Initial work is isolated engine development and GitHub Actions artifacts. No production deployment and no public auto-posting.

## Open-source research and reuse policy

Candidate projects reviewed:

1. **PeakCut** — https://github.com/haziqahmedqasmi/peakcut — MIT. Strong candidate for Twitch/Kick/YouTube stream ingestion and live capture workflows.
2. **AutoClip** — https://github.com/artbyjazi/autoclip — MIT. Strong candidate for transcription, LLM-assisted highlight selection, speaker-aware reframing, caption rendering, and a complete clip pipeline.
3. **opensource-clipping** — https://github.com/NaufalRizqullah/opensource-clipping — repository declares MIT. Candidate for face tracking, contextual B-roll, and multi-stage automation; audit bundled model/code dependencies and exact license notices before reuse.
4. **Clips Studio** — https://github.com/ColinGPT9/clips-studio — AGPL-3.0. Reference only; do not copy its code into the agency repository without a separate explicit licensing decision.

Do not blindly combine whole applications. Audit each candidate's current source, dependency tree, license, model licenses, network behavior, secrets handling, and test coverage. Prefer extracting small, well-defined modules behind our own interfaces. Preserve upstream copyright and license notices for any reused code. Avoid AGPL/GPL components in the proprietary agency code path unless the user explicitly approves the resulting obligations.

## Proposed architecture

### 1. Campaign intake and normalization

Define a versioned campaign manifest (JSON) that can be entered manually initially and later populated through an authorized marketplace/API integration.

Fields:
- campaign identifier, name, and source marketplace URL;
- niche/category as descriptive metadata only, never as a hard-coded pipeline selector;
- authorized source URL or uploaded source asset;
- permitted platforms and content-use/redistribution scope;
- required/forbidden hashtags, captions, mentions, disclosures, and overlays;
- target aspect ratio, resolution, frame rate, clip duration range, and output count;
- language, subtitle style, brand kit, hook/CTA guidance, and sound policy;
- campaign-specific validation rules and notes.

Reject incomplete briefs where rights, source access, or required campaign constraints are unclear. Do not bypass DRM, paywalls, private streams, login restrictions, or platform access controls.

### 2. Media ingestion

- Accept direct video files and supported public/authorized source URLs.
- Add Twitch/Kick/YouTube adapters only where their current terms and source permissions allow.
- Validate file type, duration, audio/video streams, resolution, and source availability.
- Normalize media metadata and create a reproducible job manifest.
- Never require the user to manually mark clip start/end times.

### 3. Understanding and highlight selection

- Transcribe with word-level timestamps using a swappable Whisper-family backend.
- Detect speakers, shot changes, silence, speech energy, and visual events where useful.
- Ask a configurable LLM to identify self-contained moments with a strong opening, coherent context, payoff, and clean ending.
- Rank candidates using hook strength, clarity, emotional/educational value, standalone context, audio/visual quality, campaign fit, and duplication risk.
- Keep timestamps and evidence for every selected segment so results are reproducible and debuggable.
- Use campaign instructions as constraints, not niche-specific code branches.

### 4. Automated editorial and rendering

- Smart 9:16 reframing with speaker/face tracking; preserve a safe crop and avoid cutting off faces or important gameplay.
- Support layouts for single speaker, two-person conversation, streamer plus gameplay, screen share, and full-frame footage.
- Word-synced captions with configurable styles, safe margins, readable contrast, and campaign-required text.
- Optional B-roll, transitions, sound effects, background music, and voice-over only when the campaign calls for them and source rights permit them.
- Render with FFmpeg to campaign-specified profiles; default short-form profile: 1080×1920, H.264 video, AAC audio, 30 FPS unless the campaign specifies otherwise.
- Preserve source meaning; do not fabricate quotes, reactions, or events.

### 5. Quality assurance and compliance gate

Run automated checks on every rendered clip:
- exact duration and aspect ratio;
- frame rate, codec, resolution, audio stream, and file integrity;
- black frames, frozen frames, silence, clipping, loudness, and abrupt cuts;
- subtitle timing, spelling, safe margins, and overlap with faces/key content;
- campaign hashtags, required disclosures, overlays, and prohibited content;
- clip similarity/duplicate detection within the job;
- source authorization and allowed destination platform.

Produce a machine-readable QC report. Failed clips are rejected or re-rendered; they are not marked campaign-ready.

### 6. GitHub Actions execution and artifacts

- Use a dedicated manually triggered workflow, e.g. `.github/workflows/clipping-render.yml`, on the `clipping` branch only.
- First interface: workflow dispatch with a campaign manifest and an authorized source URL; later add a small dashboard/API on this branch.
- Use GitHub Actions as an orchestrator and CPU renderer initially. Do not assume a hosted runner has a GPU or unlimited runtime/storage.
- Store provider credentials only in GitHub Actions secrets; never commit API keys or campaign account tokens.
- Upload MP4s, thumbnails, subtitles, job manifest, and QC report as workflow artifacts with explicit retention.
- For large/long source media, evaluate an isolated object-storage bucket such as R2 in a later phase rather than committing video files to Git.
- Do not automatically publish to TikTok, Instagram, or YouTube in the first release. Export reviewed files; platform posting APIs and campaign permissions can be assessed separately.

## Implementation phases and acceptance criteria

### Phase 0 — Source audit and technical spike
- Pin candidate repositories to reviewed commits.
- Inspect their architecture, licenses, dependency licenses, input/output contracts, and setup requirements.
- Run small test clips through candidate modules.
- Select the smallest reusable set; document rejected candidates and reasons.
- Acceptance: license inventory and an architecture decision record; no upstream code copied before audit.

### Phase 1 — Engine skeleton and campaign manifest
- Add an isolated Python-based media worker/package with typed manifest validation.
- Add job states: queued, ingesting, analyzing, selecting, rendering, validating, completed, failed.
- Add deterministic job directories and structured logs.
- Acceptance: valid/invalid manifest tests; a job can be created and validated without touching the agency application.

### Phase 2 — Ingest, transcription, and highlight detection
- Implement authorized URL/file ingestion and media probing.
- Integrate transcription and candidate segment selection.
- Persist transcript, word timestamps, candidate scores, and segment rationale.
- Acceptance: one podcast/interview and one gaming/stream sample produce timestamped candidate clips without manual in/out marking.

### Phase 3 — Editorial rendering
- Integrate smart crop, layout selection, captioning, and FFmpeg rendering.
- Add campaign-driven visual presets without locking the engine to a niche.
- Acceptance: source examples from at least three different content categories render to valid 9:16 MP4s; face/speaker framing and subtitles pass visual review.

### Phase 4 — Campaign compliance and QC
- Implement manifest-driven checks and QC report.
- Add automated rejection/retry rules.
- Acceptance: deliberately invalid clips fail for the correct reasons; compliant test clips pass.

### Phase 5 — GitHub Actions pipeline
- Add manual workflow dispatch, secrets validation, caching where safe, job execution, and artifact upload.
- Keep concurrency and timeout limits explicit.
- Acceptance: a test campaign runs end-to-end on the `clipping` branch and exposes MP4 plus QC artifacts; no production deployment is triggered.

### Phase 6 — Dashboard and marketplace integrations
- Only after the engine is stable, add a branch-local UI for campaign submission, job history, previews, and downloads.
- Add marketplace integrations only through documented, authorized APIs or user-provided campaign manifests; do not scrape behind authentication or evade rate limits.
- Acceptance: one campaign can be submitted and tracked without editing workflow YAML.

## Initial technical decisions

- Branch isolation: `clipping` from `main`.
- Execution: GitHub Actions, manually triggered first.
- Media processing: FFmpeg plus modular Python workers.
- Transcription/highlight intelligence: provider adapters, so Whisper and LLM vendors can be changed without rewriting the pipeline.
- Output: 9:16 MP4 plus subtitles, thumbnail, manifest, and QC JSON.
- Scope: all niches; campaign manifest controls editing and compliance.
- No automatic posting in the initial release.
- No production deployment and no merge to `main`.

## Immediate next actions

1. Audit PeakCut and AutoClip source trees and lock their reviewed commit SHAs.
2. Compare their render pipelines and select reusable components.
3. Implement Phase 0 and Phase 1 only, then run tests.
4. Proceed phase-by-phase, keeping every change on `clipping`.
