# Custom WebRTC calling and private Boson copilot

This implementation replaces the retired LiveKit/Daily guidance-room approach with a first-party one-to-one browser call flow.

## Architecture

- Browser media: native WebRTC peer connection, Opus negotiated by the browser, echo cancellation/noise suppression/automatic gain control enabled for microphone capture.
- Signaling: Cloudflare Durable Object `CallSignalingRoom`, one room per call. Only authenticated call participants receive five-minute signed signaling tickets. The Durable Object validates tickets and allows one client and one operator socket.
- NAT traversal: Cloudflare Realtime TURN managed service. TURN credentials are minted server-side for each authenticated call participant with a one-hour TTL. STUN is available as a direct ICE candidate fallback.
- Persistence: D1 `call_sessions` records client ownership, inviter, lifecycle and hashed invitation token. Call invitations expire after 24 hours.
- Copilot: the agency operator alone can mint a short-lived Boson client secret. The operator browser receives only that ephemeral credential. Once the remote customer track is negotiated, it is captured separately, downsampled to 24 kHz PCM16 and streamed to Boson using the documented `realtime` / `bai-client-secret.<ephemeral>` WebSocket subprotocol. Session output is text-only; suggestions render only in the operator UI. The customer peer is never given the Boson token or socket.

## Required Worker secrets

Configure these with `wrangler secret put` (do not commit values):

- `CALL_SIGNING_SECRET`: random high-entropy secret, at least 32 bytes, used to sign short-lived signaling tickets.
- `CF_TURN_KEY_ID`: Cloudflare Realtime TURN key ID.
- `CF_TURN_API_TOKEN`: API token allowed to create TURN credentials for that TURN key.
- `BOSON_API_KEY`: Boson API key. Never expose this long-lived key to browsers.

Cloudflare TURN setup: create a TURN key in the Cloudflare dashboard/API, then configure the key ID and token above. The backend calls `https://rtc.live.cloudflare.com/v1/turn/keys/{key_id}/credentials/generate-ice-servers` with a 3600-second TTL. The browser receives only the short-lived ICE server credentials.

## Deployment

1. Merge this PR after CI.
2. GitHub Actions applies migration `0136_custom_webrtc_calls.sql` and deploys the Durable Object binding/migration in `wrangler.json`.
3. Add the three secrets above before enabling live calls. Without TURN credentials, direct STUN may work, but relay fallback is unavailable. Without Boson, calls can still work but the private copilot is unavailable.
4. Test with two separate browsers/devices and different networks: admin creates an invitation for a selected active client; client opens it while authenticated; both grant microphone permission; verify two-way audio, end-call cleanup, TURN relay candidate selection and private operator-only Boson text suggestions.

## Current implementation limits / next hardening

- This is an audio-only one-to-one call path; no video, recording, group rooms, PSTN dial-out or call queue.
- The call invitation is a bearer URL and is intentionally short-lived (24 hours); it must be sent only to the selected client.
- Current browser PCM conversion uses small block averaging for 24 kHz conversion. For production audio fidelity, replace ScriptProcessor with an AudioWorklet and a tested stateful anti-alias resampler; add a level meter and call stats (RTT, jitter, packet loss, selected ICE candidate pair).
- Add rate limits for call creation, TURN credential issuance and Boson secret issuance; add scheduled cleanup of expired call rows.
- Test mobile Safari/Chrome backgrounding and reconnect/ICE restart before declaring production-ready.

## Privacy

The operator's Boson panel is only rendered for admin accounts. Boson credentials are minted only by an admin-protected endpoint. Customer audio is sent to Boson for copilot processing; inform customers and obtain any required consent before using this feature. Do not enable call recording by default.
