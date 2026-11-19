# ChatGPT-authored website deployment

ChatGPT creates website source in the conversation and commits it to this repository. GitHub Actions never calls an AI model, fetches prompts, or generates website code. Its only job is to validate an exact committed revision and deploy it to an isolated Cloudflare preview.

## Source layout

Commit each website build under:
- `sites/<website_id>/<request_id>/public/index.html`
- `sites/<website_id>/<request_id>/public/assets/styles.css`
- `sites/<website_id>/<request_id>/public/assets/app.js`

The HTML must link to `/assets/styles.css` and `/assets/app.js`. Browser code must not contain provider credentials. Actions does not run build scripts supplied by the website source.

## Flow

1. Create a production request in Novel.
2. Give the website prompt to ChatGPT in this conversation.
3. ChatGPT authors and commits the files above.
4. Supply the exact 40-character commit SHA and request-scoped source path to the deployment action.
5. Novel dispatches GitHub Actions with job ID, request ID, website ID, source SHA, and source path.
6. Actions checks out the trusted runner separately from the exact source commit, validates static files, and deploys an isolated Cloudflare Worker preview.
7. The authenticated callback stores preview metadata and source hashes only. It does not upload generated source files to Novel.
8. Agency review, client approval, domain connection, and production publication remain separate approval stages.

## Novel Worker configuration

- `GITHUB_TOKEN`: fine-grained token limited to this repository with Actions: Read and write.
- `GITHUB_REPOSITORY`: owner/repository.
- `GITHUB_BUILD_REF`: branch containing the workflow (normally main after merge).
- `BUILD_CALLBACK_TOKEN`: high-entropy secret matching the GitHub Actions secret.

## GitHub Actions secrets

- `NOVEL_BUILD_API_URL`: canonical HTTPS origin of the deployed Novel Worker.
- `NOVEL_BUILD_CALLBACK_TOKEN`: same value as Novel Worker `BUILD_CALLBACK_TOKEN`.
- `CLOUDFLARE_API_TOKEN`: Workers Scripts:Edit and Account Settings:Read for preview account.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID.

No OpenAI API key or AI model variable is required.

## Isolation

- Trusted deployment runner and website source are checked out into separate directories.
- Website source scripts are never executed by Actions.
- Source path must exactly match website and request IDs.
- Preview uses a random Worker secret exchanged for a Secure, HttpOnly, SameSite=Strict cookie.
- Preview is noindex/no-store and disables write API actions.
- Preview does not attach a custom domain or publish production.
