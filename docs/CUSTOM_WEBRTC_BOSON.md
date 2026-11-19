# Custom WebRTC calling and private Boson copilot

## Architecture
- Native browser WebRTC for one-to-one audio. No LiveKit and no Durable Objects.
- D1 stores call sessions and WebRTC signaling messages. Authenticated participants poll D1 for offer/answer/ICE messages. Signaling is scoped to the client tenant and the operator assigned to that call.
- ExpressTURN is the TURN provider. The Worker reads `TURN_SERVER`, `TURN_USERNAME`, and `TURN_PASSWORD` secrets and returns them only to authenticated participants in that call. No Cloudflare TURN API is called and no Cloudflare TURN token/key is required.
- Boson uses the existing `BOSON_API_KEY` Worker secret. The backend mints a short-lived client secret only for the agency operator. The operator's browser forwards the remote customer audio track to Boson; output is text-only and displayed only in the operator interface.
- Clients initiate calls from their authenticated client portal. The existing reusable client login link remains the only access link; there are no separate call invitations.

## Worker secrets
Already configured: `BOSON_API_KEY` (reuse the existing secret).
Add when ready:
- `TURN_SERVER`: one or more comma-separated TURN URLs, e.g. `turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp`.
- `TURN_USERNAME`: ExpressTURN username.
- `TURN_PASSWORD`: ExpressTURN password.

The TURN credentials are necessarily delivered to the authenticated browser to establish ICE relay connectivity. Use provider-generated temporary credentials if ExpressTURN supports them; otherwise use a dedicated credential with restricted quota/rotation.

## Call flow
1. Client signs in using the existing reusable client portal link.
2. A persistent Live call card is embedded in the client dashboard. Client selects Call agency.
3. D1 creates a two-hour pending call record. The agency Live calls panel lists pending calls.
4. Operator joins. The client and operator exchange SDP and ICE candidates through authenticated D1 polling endpoints.
5. Native WebRTC carries encrypted audio. The operator receives a separate private Boson copilot stream from the remote customer track.
6. Either participant can end the call; the session and its signaling messages expire with the call.

## Deployment
- Apply migration `0136_custom_webrtc_calls.sql` and deploy the Worker.
- No Durable Object binding or migration is required.
- No Cloudflare TURN credentials are required.
- Add ExpressTURN secrets whenever they are available. Until then, calls can attempt direct connectivity using the public STUN server but relay fallback is unavailable.
- Keep `BOSON_API_KEY` as the existing Worker secret; do not add it to source control or the frontend.

## Validation and known limitations
CI validates types, unit/security tests, deployment configuration and production build. Real two-device audio, provider TURN relay selection and live Boson suggestions still require live browser/device testing and the configured provider secrets.
The current browser audio capture enables echo cancellation, noise suppression and automatic gain control. A production audio-quality pass should add an AudioWorklet resampler, call stats (RTT, jitter, packet loss, selected candidate pair), ICE restart and Android background/reconnect tests.
