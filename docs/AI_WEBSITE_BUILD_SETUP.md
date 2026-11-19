# AI website build automation setup

The production workspace can dispatch `.github/workflows/website-ai-build.yml` after an agency user creates a versioned production request. The workflow fetches the immutable prompt snapshot from the Novel Worker, asks the OpenAI API to generate a static website, deploys it to a per-job Cloudflare Workers preview, and posts the generated files and preview URL back to Novel. The callback creates a `website_builds` record in `ready` state; the existing agency internal-review and client-approval endpoints remain the approval gates.

## Required Cloudflare Worker configuration

Set these as Worker secrets/variables on the Novel agency Worker:

- `GITHUB_TOKEN` — fine-grained GitHub token restricted to this repository, with Actions: Read and write and Contents: Read. It is used only to call workflow_dispatch.
- `GITHUB_REPOSITORY` — repository in owner/name format.
- `GITHUB_BUILD_REF` — branch containing the workflow (normally `main` after this PR is merged).
- `BUILD_CALLBACK_TOKEN` — long random secret shared with the GitHub Actions secret of the same name.

Do not use a personal account password. Prefer a fine-grained token restricted to this single repository.

## Required GitHub Actions secrets

Configure these in repository Settings → Secrets and variables → Actions:

- `OPENAI_API_KEY` — API key for website generation. This is an OpenAI API key, not a ChatGPT login/session token.
- `NOVEL_BUILD_API_URL` — canonical HTTPS origin of the deployed Novel Worker, e.g. `https://novel-web-agency.aziza-naser-et.workers.dev`.
- `NOVEL_BUILD_CALLBACK_TOKEN` — same random value as the Novel Worker `BUILD_CALLBACK_TOKEN`.
- `CLOUDFLARE_API_TOKEN` — Cloudflare API token with Workers Scripts:Edit and Account Settings:Read for the target account.
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID used for preview deployments.

Optional Actions variable: `OPENAI_WEBSITE_MODEL` (defaults to `gpt-4.1-mini`).

## Operational behavior and security

- Workflow inputs contain only opaque request/job IDs. Prompt text is fetched server-to-server from the frozen database snapshot.
- The callback is authenticated with a shared high-entropy bearer secret. Generated source hash is recomputed by Novel before files are stored.
- Each build deploys a separate Workers preview script and receives a random preview token stored as a Worker secret. The token is exchanged for a Secure, HttpOnly, SameSite=Strict cookie; the preview link expires after five days.
- Preview responses are noindex and no-store. POST form submissions are disabled in preview to avoid creating real customer enquiries/bookings during review.
- The generated site calls Novel's same-origin website API for read-only service/availability data. Provider credentials are never supplied to the generation model or placed in generated browser code.
- Workflow failures are returned to the production request and displayed in the agency workspace.
- The build pipeline only produces a preview. It does not attach a custom domain or publish production. Agency internal approval, client approval, domain verification, and the separate publication workflow remain required.
- AI-generated code is untrusted. The workflow rejects remote scripts/iframes and deploys it in a separate preview Worker. Review the generated result before approval.

## First activation

The workflow must exist on the repository's default branch for GitHub's workflow_dispatch API to accept dispatches. Merge the PR only after review, then configure the secrets above. Until then, the UI and workflow code can be verified by CI, but a live dispatch from the Worker will not be possible.
