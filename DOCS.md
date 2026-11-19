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

Current catalogue: Twilio and Sinch (SMS); Geoapify and LocationIQ (maps); Google Places API and Google Business Profile API (reviews); PostHog (analytics); Chatwoot (live chat API). Umami and Crisp were removed because their configured API workflows require a website/property identifier; DChat was removed because it requires a separate self-hosted service. Google Places now accepts only an API key and is intended to resolve the business from its existing business name/address through Places Text Search; Google documents Text Search as accepting a text query and returning place candidates, after which a place identifier is returned by the API rather than manually entered by the client. See the [Text Search API](https://developers.google.com/maps/documentation/places/web-service/text-search) and [Place Details API](https://developers.google.com/maps/documentation/places/web-service/place-details). PostHog event capture uses the project API key; its personal API key is optional and only for private query/reporting endpoints. See [PostHog API overview](https://posthog.com/docs/api). Chatwoot requires API base URL, account ID, inbox ID and access token; these are Chatwoot account/API resource credentials, not a client Website ID, and the integration must use Novel's own chat interface rather than asking clients to embed a Chatwoot widget. Google Business Profile requires approved API access and OAuth; it remains agency-only. Provider-specific operational adapters and OAuth flows must be implemented before any entry is described as production-connected. A stored credential alone does not mean the external feature is live.

Daily and LiveKit room storage is retired by migration `0129_remove_guidance_and_provider_catalogue.sql`; the migration drops both legacy room tables after the calling feature has been removed from the application.
