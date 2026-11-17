# Nexus Boson Copilot

A private, text-only Higgs Realtime copilot for Novel Web Agency guidance rooms.

## Behavior

- Joins only when dispatched as `nexus-boson-copilot`.
- Subscribes to the deterministic `client-...` participant identity supplied in dispatch metadata.
- Uses Boson Higgs Realtime with `output_modalities=["text"]`.
- Publishes no microphone, speaker, camera, or screen-share track.
- Disables LiveKit's default room-wide text/transcription output.
- Sends committed copilot suggestions on the `nexus.copilot` text-stream topic to `admin-...` identities only.
- Keeps a small in-memory queue while no administrator is present; no transcript or suggestion is persisted by this service.

The client portal displays an explicit notice and requires acknowledgement before dispatch. Only the client's microphone track is linked to the agent; the consultant's microphone is not sent to Boson. The app does not request call recording, but provider-side processing and retention are subject to LiveKit and Boson's policies.

## Deploy to LiveKit Cloud

Install the LiveKit CLI, link your LiveKit Cloud project, and create a local secrets file containing your Boson key:

```bash
lk cloud auth
printf 'BOSON_API_KEY=YOUR_KEY_HERE\\n' > secrets.env
lk agent create --region us-east --secrets-file ./secrets.env
```

Replace the placeholder locally; do not commit the file. The CLI writes a `livekit.toml` file for this agent. If your main consultation clients are in the United States, `us-east` is a reasonable starting region; choose a region close to the majority of clients.

The `secrets.env` file must contain `BOSON_API_KEY=...`. Keep it local; it is ignored by Git. Choose a deployment region close to the primary client base. If your clients are mainly in the United States, `us-east` is a reasonable starting point.

For subsequent code releases:

```bash
lk agent deploy --secrets-file ./secrets.env
```

LiveKit Cloud injects the project's `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` into the agent runtime. The Boson key belongs in the LiveKit Cloud agent secrets, not in the Cloudflare Worker or browser bundle.

## Local validation

```bash
pip install -r requirements.txt
export BOSON_API_KEY="..."
lk agent dev
```

A deployed agent also requires the Worker-issued participant JWT to include a room configuration dispatch for `nexus-boson-copilot` with `client_identity` metadata. The Worker implementation in this repository supplies that dispatch configuration.
