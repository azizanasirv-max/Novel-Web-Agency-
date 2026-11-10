# Novel Web Agency

A website-agency operations platform with three connected interfaces:

1. **Public website** — agency services and client sign-in entry point.
2. **Admin dashboard** — manage prospects, clients, websites, projects, payments, requests, handovers and audit events.
3. **Client portal** — each authenticated client sees only their own organization, websites, projects, payment records, requests and handover information.

## Stack

- React, TypeScript, Vite and Tailwind CSS
- Hono API on Cloudflare Workers
- Cloudflare D1 for production relational data
- Single-use magic-link authentication with HTTP-only session cookies
- Manual client invitation delivery: admins generate a secure link and prepare a Gmail message

R2 is not required by the current application and is not configured.

## Local development

```bash
bun install
bun run lint
bun run test
bun run build
bun run dev
```

Local development and tests use the isolated SQLite adapter. Production requests use the Cloudflare D1 binding only.

## Production deployment

The GitHub Actions workflow `.github/workflows/stage2-ci.yml` runs TypeScript checks, tests and a production build. On pushes to `main`, it then builds the deploy artifact, applies pending D1 migrations, and deploys the Worker and static assets.

Required GitHub repository Actions secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

The Worker also requires the Cloudflare runtime secrets `RATE_LIMIT_SECRET` and (only if automatic transactional email is enabled) `RESEND_API_KEY`. Set `EMAIL_FROM` to a sender address permitted by the email provider.

## Client invitation workflow

1. An admin creates a client record in the Admin Dashboard.
2. The admin selects **Prepare invitation** for that client.
3. The API issues a cryptographically random, single-use token; only its SHA-256 hash is stored.
4. The invitation is valid for 12 hours. Issuing a replacement invalidates previous unused links for that email.
5. The admin copies a formatted email or opens a pre-addressed Gmail draft and sends it manually.
6. The client opens the sign-in link and is routed to the Client Portal.

The invitation URL is a bearer credential. Share it only with its intended recipient. Session lifetime remains 7 days.

## Data and security boundaries

- Public admin registration is not provided.
- Admin API routes require an authenticated admin session.
- Client API access derives tenant identity from the authenticated server-side session, not caller-supplied role headers.
- Client website, domain, request, payment, project and handover queries are scoped to the authenticated client's tenant.
- Magic-link tokens and session tokens are stored as hashes.
- The Whop webhook remains deliberately disabled until signature verification is implemented.
- The current product records payment data; it does not process payments.

## Operational limitations

- Client website hosting, domain purchases, domain DNS changes, code export delivery and payment-provider processing are not automated by this platform yet.
- A recorded website/domain/handover entry is an operational record, not proof that DNS is configured or ownership has transferred.
- Automatic email sending requires a supported sender configuration. Manual invitations do not require Resend.
