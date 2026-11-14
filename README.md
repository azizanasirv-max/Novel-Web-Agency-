# Novel Web Agency

A focused website-agency platform with three connected interfaces:

1. **Public website** — explain the agency's website services and provide client sign-in.
2. **Admin dashboard** — manage prospects, clients, services, website projects, payments, preview links and client website-change requests.
3. **Client portal** — see website progress, open a preview, approve it, review assigned services and submit website changes.

## Client delivery workflow

1. Create a prospect, qualify it, and convert it once into a client tenant. Conversion initializes the client's single order record and preserves the prospect-to-client relationship.
2. Prepare a secure client invitation and attach the agency-approved website preview to that same client tenant.
3. Client reviews the preview, completes onboarding and business details, signs the agreement, then pays the 50% project deposit through Whop.
4. Create and manage the website and delivery project under the same client tenant.
5. Share preview links from the website workspace.
6. The client approves the preview or submits a website change request.
7. Update project status and delivery details. Payment totals are changed only by verified Whop webhooks.
8. Collect the remaining 50% through verified Whop checkout before publication; then manage hosting and care through the existing order workflow.

Agency project payments are separate from client website functionality. The platform does not provide payment processing features on client websites. Project payment totals are never editable through admin progress forms; they are updated only after verified Whop webhooks.

## Stack and development

React, TypeScript, Vite, Hono, Cloudflare Workers and D1.

```bash
bun install
bun run lint
bun run test
bun run build
bun run dev
```

## Deployment

Pushes to `main` run GitHub Actions verification and Cloudflare deployment. Required GitHub Actions secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The Worker requires `RATE_LIMIT_SECRET`; automatic email delivery is optional.

## Security

Admin routes require an administrator session. Client API access is tenant-scoped using the authenticated session. Preview approval verifies website ownership. Magic-link and session tokens are stored as hashes. Internal project notes and internal-only updates are excluded from client-facing responses.

## Website preview access

Managed website-build preview links are signed with a random 256-bit token whose SHA-256 hash is stored in D1. Each link is valid for five days. The same URL and token remain valid when the build moves from agency review to client review; approving a build must not rotate the token. Administrators can issue a fresh five-day link when needed. Standalone source-build preview sessions use an HttpOnly, Secure, SameSite=Strict cookie with a five-day lifetime.
