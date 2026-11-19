# Novel Web Agency — Current Architecture and Operations

## Product interfaces

### Public website
The public home page describes Novel Web Agency's website services and provides a sign-in route. It does not expose private account data.

### Admin dashboard
Authenticated administrators can manage prospects, client tenants, websites, projects, payment records, client requests, handovers and audit logs. Client creation provisions a linked client-role user. There is no public client self-registration.

### Client portal
Authenticated client users can view their own company record, websites, domains, projects, payment records, change requests and handover status. Tenant identity is derived from the validated server-side session.

## Runtime architecture

- Frontend: React + TypeScript + Vite.
- API: Hono running on Cloudflare Workers.
- Production database: Cloudflare D1 through the `DB` binding.
- Local/test database: isolated in-memory SQLite through `src/backend/db.local.ts`.
- Static assets: Vite output in `dist/`, served through the Worker assets binding.
- Object storage: R2 is not currently required or configured.

## Authentication

- Magic-link tokens are generated with cryptographically secure randomness.
- Only SHA-256 token hashes are stored.
- Magic links expire after **12 hours** and are single-use.
- Creating a new manual client invitation invalidates previous unused magic links for that client email.
- Session cookies are HTTP-only, secure in production, SameSite=Lax and valid for **7 days**.
- Session credentials are stored as hashes.
- Admin access is controlled by server-side role checks.
- Client tenant access is enforced by server-side client ownership checks.

## Manual client invitation

1. Create the client in Admin Dashboard → Clients.
2. Choose **Prepare invitation** beside the client.
3. The backend creates a single-use link and returns it only to the authenticated admin.
4. The admin can copy a rich HTML invitation (with a clickable client portal button) and paste it into Gmail, or open a pre-addressed Gmail draft with a clickable URL.
5. Send the invitation to the exact client email shown in the dialog.

The raw link is a bearer credential and must not be posted publicly or included in logs. It expires after 12 hours.

## Environment and secrets

Production Worker configuration is in `wrangler.json`.

Required GitHub Actions repository secrets:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

Required Cloudflare Worker secret:
- `RATE_LIMIT_SECRET` — unique random secret, at least 32 bytes.

Optional Cloudflare Worker secrets/variables for automatic email:
- `RESEND_API_KEY`
- `EMAIL_FROM`

Manual client invitations are independent of Resend delivery.

## Deployment workflow

On pushes to `main`, GitHub Actions:
1. Installs the locked Bun dependencies.
2. Runs TypeScript checks.
3. Runs unit and security tests.
4. Builds the production frontend and Worker bundle.
5. Rebuilds the static asset output in the deployment job.
6. Verifies Cloudflare deployment secrets are present.
7. Applies pending remote D1 migrations.
8. Deploys the Worker and static assets.

A deployment is considered successful only when the deploy job completes successfully. A successful build alone does not prove that the Worker is live.

## Explicitly incomplete integrations

- Whop webhook processing is disabled until signature verification is implemented.
- Payment entries are records only; the application does not charge cards or process subscriptions.
- Domain entries are records/status tracking only; the application does not register domains or configure DNS.
- Website handover records track requests; actual repository transfer, hosting transfer and export delivery are not automated.
- R2 storage is not configured or required for the current stages.

## Verification

Run locally:

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
```

The repository's Vitest suite uses deterministic test fixtures in local SQLite. Those fixtures are test data only and are not production accounts.


## Website functionality providers

The client onboarding flow treats booking, enquiries, estimates, email notifications, customer management, staff scheduling, and custom forms as Novel-native features. These cannot be switched to an external provider.

External REST provider choices are maintained in `src/shared/integrationCatalog.ts`. The agency enables or disables choices from Admin → Integrations & Storage. Client choices are read from `GET /api/integrations/catalog`; availability is enforced again by `PUT /api/integrations/config` on the Worker. Provider credentials are encrypted using the existing AES-256-GCM credential vault and are not returned to browser reads.

Current catalogue: Twilio and Telnyx (SMS); Geoapify and LocationIQ (maps); Google Places API and Google Business Profile API (reviews); PostHog (event capture); Chatwoot (live chat API). Sinch was replaced because its standalone SMS API is maintained for existing customers while new customers are directed to its Conversation API. See [Sinch's current SMS API guidance](https://support.sinch.com/hc/en-us/articles/53494070984723-SMS-Service-Plans-Service-Plan-IDs-and-API-Tokens) and [Telnyx's REST send-message API](https://developers.telnyx.com/docs/messaging/messages/send-message). Umami and Crisp were removed because their configured API workflows require a website/property identifier; DChat was removed because it requires a separate self-hosted service. Google Places now accepts only an API key and is intended to resolve the business from its existing business name/address through Places Text Search; Google documents Text Search as accepting a text query and returning place candidates, after which a place identifier is returned by the API rather than manually entered by the client. See the [Text Search API](https://developers.google.com/maps/documentation/places/web-service/text-search) and [Place Details API](https://developers.google.com/maps/documentation/places/web-service/place-details). PostHog event capture uses the project API key; its personal API key is optional and only for private query/reporting endpoints. See [PostHog API overview](https://posthog.com/docs/api). Chatwoot requires API base URL, account ID, inbox ID and access token; these are Chatwoot account/API resource credentials, not a client Website ID, and the integration must use Novel's own chat interface rather than asking clients to embed a Chatwoot widget. Google Business Profile requires approved API access and OAuth; it remains agency-only. Provider-specific REST adapters now exist in `src/backend/providerAdapters.ts`; the action contracts are listed below. A stored credential alone does not mean the external feature is live: an integration must be assigned to a website, connection-tested, and granted explicit agent execution permission where an agent will use it. No provider API has been live-tested against customer credentials in this development session.

Daily and LiveKit room storage is retired by migration `0129_remove_guidance_and_provider_catalogue.sql`; the migration drops both legacy room tables after the calling feature has been removed from the application.


### Unified Novel website API and credential ownership

Client and agency credentials use the same encrypted credential vault and the same provider REST adapters. Each website feature has one configured provider in `website_integrations`. At execution time Novel resolves a connected credential for that website and provider, preferring a client-owned credential and falling back to an agency-owned credential. A credential is eligible only when it belongs to the same client tenant, is not revoked, is marked connected, and is scoped to that website or shared at the client level. The browser never receives decrypted credentials.

Trusted website backends use the versioned endpoint:

```http
POST /api/v1/websites/{websiteId}/integrations/{feature}/{action}
Authorization: Bearer nvl_live_...
Content-Type: application/json
```

Example SMS request (only from a trusted server, with explicit recipient consent):

```json
{
  "to": "+15557654321",
  "message": "Your appointment is confirmed.",
  "consent": true
}
```

The API key is website-scoped and action-scoped. An authenticated client or agency administrator creates it through `POST /api/integrations/api-keys` with `website_id`, `label` and a list of scopes such as `sms.send_sms`, `maps.geocode`, or `analytics.track_event`. The agency separately controls provider availability and whether clients may supply their own credentials for each provider from Admin → Integrations & Storage. Migration 0133 stores this policy independently from provider availability. Agency-only providers and providers with client credential entry disabled must be configured by the agency. The raw key is returned once; only its SHA-256 hash and a short prefix are stored. Keys can be listed without their secret using `GET /api/integrations/api-keys?website_id=...` and revoked using `DELETE /api/integrations/api-keys/{id}`. The API applies per-key/IP rate limiting, records provider usage, and requires an `Idempotency-Key` header for write actions (including SMS, chat writes, analytics capture and review replies). Completed responses are cached for 24 hours per key; reusing the same idempotency key with a different payload returns a conflict, and concurrent duplicates do not execute twice. Never put a website API key in browser JavaScript, public HTML, mobile apps, or source control. Browser code should call the website's own backend, which holds the Novel key as a server environment secret.

The versioned API authenticates the website by bearer key, checks the key's feature/action scope, verifies the website is active and the provider remains agency-enabled, resolves the configured provider and encrypted credential, executes only allowlisted adapter actions, and returns a normalized response with a request ID. Write actions require idempotency keys to prevent duplicate provider-side effects when network requests are retried. Vendor API keys are never accepted in the request payload. For SMS, the endpoint additionally requires `consent: true`, an E.164 destination, and a bounded message length. Production deployments should additionally enforce opt-out/suppression lists and destination/cost controls before enabling bulk use.

The existing authenticated portal endpoints remain for credential setup, provider verification, configuration, usage reporting and agent permissions. The versioned website API is the stable integration contract for generated websites and their trusted backend services; it is not a public browser-side credential.

### Backend provider action contract

All provider requests run server-side. The browser and generated client websites must call Novel's authenticated integration action route; they must never receive provider secrets or call vendor APIs with those secrets directly. The agent action route is `POST /api/integrations/agent/execute` with `website_id`, `feature`, `action`, and `payload`. It requires a connected website integration and an explicit `can_execute_actions` grant.

Supported action names and payloads:

| Feature / provider | Action | Payload |
| --- | --- | --- |
| Twilio / Telnyx SMS | `send_sms` | `to` (E.164), `message` |
| Geoapify / LocationIQ | `geocode` | `address` or `query`, optional `limit` |
| Geoapify / LocationIQ | `route` | `waypoints: [{lat,lon}, ...]`, optional `mode` (`drive`, `walk`, `bicycle`, `truck`, `scooter`, `motorcycle`) |
| Google Places | `lookup_reviews` | `business_name`, optional `address` |
| Google Business Profile | `list_reviews` | optional `page_size`, `page_token` |
| Google Business Profile | `reply_to_review` | `review_id`, `comment` |
| PostHog | `track_event` | `event`, `distinct_id`, optional `properties` |
| Chatwoot | `create_contact` | `name`, plus `email` or `phone_number` |
| Chatwoot | `create_conversation` | `contact_id`, optional `source_id`, `status` |
| Chatwoot | `send_message` | `conversation_id`, `content`, optional `private`, `message_type` |
| Chatwoot | `list_conversations` | no required payload |

Connection tests are provider-specific. Twilio and Telnyx perform authenticated account/API reads; Geoapify and LocationIQ perform a minimal geocoding request; Google Places performs a Text Search request; PostHog submits a test event; Chatwoot reads the authenticated profile; Google Business Profile reads one review from the configured location. Some tests may incur provider usage or create a test analytics event. Google Places review retrieval requests the Enterprise + Atmosphere review fields and can be materially more expensive than basic place lookup; Google documents that reviews are among its highest Places field tiers. See [Google Places field tiers](https://developers.google.com/maps/documentation/places/web-service/data-fields).

Operational boundaries:
- Maps adapters currently return geocoding and route data; the future website renderer still needs to display that data using an approved map renderer and its required attribution. This backend does not proxy map tiles.
- Google Places returns a limited selection of public reviews and relies on text search matching; the client website must display the correct matched business and follow Google's attribution/content policies.
- Google Business Profile is agency-only and requires the agency's approved API access plus valid OAuth credentials. Refresh-token credentials are supported; token refresh is performed server-side.
- PostHog currently supports event ingestion only, with optional API-host selection for EU or self-hosted regions. It does not yet provide private dashboard/report queries or session replay retrieval.
- Chatwoot currently supports API contacts, conversations and messages. Novel must still build the customer-facing chat UI and map its session identity to Chatwoot contacts/conversations; clients do not install the Chatwoot website widget.
- SMS send actions submit billable messages. They must be called only after explicit user intent/consent, and the application must implement opt-out handling, destination restrictions, and provider-specific compliance (including US A2P registration where applicable).
- Inbound SMS webhooks, delivery-status webhooks, Chatwoot inbound event webhooks, retries/idempotency, and provider rate/cost limits are not yet implemented. Do not claim inbound messaging or delivery receipts are operational.
