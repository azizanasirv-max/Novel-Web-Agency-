# NexusWeb isolated website demo

This directory contains a separate, deployable website service used to test the client-facing website and small agency/client workspace. It does **not** replace or deploy the production `novel-web-agency` Worker.

## What works

- Public business website at `/site/<slug>` (the root path opens the Aster demo).
- Real enquiry form persisted in D1 and scoped to the website's client.
- Admin sign-in, client creation, per-client website content, image upload and enquiry review.
- Client sign-in, their own website URL, text/contact/service/fee editing and enquiry viewing.
- Server-side tenant scoping: client sessions derive their client ID from the authenticated user; they cannot select another tenant.
- D1 migration history and isolated asset/content/enquiry records.

## Routes

- `/login` — sign in
- `/dashboard` — agency workspace
- `/portal` — client workspace
- `/site/aster-demo` — sample business website
- `/api/health` — deployment/database health

## Deployment option 1: direct Cloudflare

From the `demo/` directory, with Wrangler authenticated to the intended Cloudflare account:

```sh
wrangler d1 migrations apply nexus-static-test-db --remote --config wrangler.jsonc
wrangler deploy --config wrangler.jsonc
```

## Deployment option 2: GitHub Actions

The workflow `.github/workflows/demo-cloudflare-deploy.yml` runs on changes under `demo/` on `main`, or manually via **Actions → Deploy isolated NexusWeb demo → Run workflow**.

It requires repository Actions secrets:
- `CLOUDFLARE_API_TOKEN` — a token with permission to deploy Workers and manage the target D1 database.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID.

The workflow applies the demo migrations, deploys only `nexus-static-d1-test`, then checks `/api/health`. The existing production workflow explicitly ignores demo-only changes.

## Demo admin

The initial demo administrator is `aziza.nasir.v@gmail.com`. The temporary password is supplied separately to the account owner; it is not stored in this README. Change it before using this demo with real clients.

## Important limitations

- This is a test deployment, not a production-ready client delivery platform.
- Custom domain is currently recorded as a field only; DNS and Cloudflare custom-domain provisioning are not automated.
- Client self-editing is limited to business text, contact information, service descriptions and fees. Image uploads and broader design/layout changes remain agency-controlled.
- Image files are currently stored in D1 as base64 for this small test. Move them to object storage when R2 or another suitable storage option is enabled.
- No payment collection, contracts, automated email invitations, or ownership transfer are implemented here.
