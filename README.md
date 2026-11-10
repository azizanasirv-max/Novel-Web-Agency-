# Novel Web Agency

A focused website-agency platform with three connected interfaces:

1. **Public website** — explain the agency's website services and provide client sign-in.
2. **Admin dashboard** — manage prospects, clients, services, website projects, payments, preview links and client website-change requests.
3. **Client portal** — see website progress, open a preview, approve it, review assigned services and submit website changes.

## Client delivery workflow

1. Create a client and prepare a secure invitation.
2. Record the agreed website service and payment.
3. Create the website and delivery project.
4. Share a preview link from the admin dashboard.
5. The client reviews and approves the preview or submits a website change request.
6. Update the existing project status through delivery and completion.
7. Keep ongoing maintenance as an assigned service. There is no separate maintenance or ownership-handover module.

Payment entries are records only; the platform does not currently charge cards or process subscriptions. Preview URLs are supplied by the agency; website building, hosting, domain registration and DNS configuration are not automated by this platform.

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
