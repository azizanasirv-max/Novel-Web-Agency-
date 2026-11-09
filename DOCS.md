# NexusWeb Agency Platform — Stage 1.1 Verification & Architecture Documentation

## 1. Executive Summary & Verification Status
NexusWeb Agency Platform has completed **Stage 1.1 Final Security and Production Verification**.

### Verification Summary
- **TypeScript Type Checks (`npm run lint`)**: Passed (0 errors).
- **Frontend SPA Production Build (`vite build`)**: Succeeded (`dist/index.html`, `dist/assets/*`).
- **Cloudflare Worker Production Build (`npm run build:worker`)**: Succeeded (`dist/worker.js`, 823.5 kB ESM bundle).
- **Database Migrations Validation**: Verified (`migrations/0001_initial_schema.sql` creates all 7 core tables).
- **Automated Security Test Suite (`npm test`)**: **16 / 16 tests passed** (100% pass rate).

---

## 2. Authentication Architecture Audit
The platform currently uses a custom passwordless authentication system centered on single-use magic links and `nexus_session` cookies. `better-auth` is installed in `package.json` but is currently **uninitialized** pending a separate migration. All active authentication logic is handled by `/src/backend/auth.ts`.

### Security Controls Enforced:
1. **Single-Use Magic Links**:
   - Magic link tokens are cryptographically generated (`crypto.randomBytes(32)`), hashed via SHA-256 in `access_tokens`, and marked `used = 1` immediately upon first verification. Re-verification attempts are rejected (`400 Invalid or Expired Link`).
2. **Expiration Enforcement**:
   - Magic links expire strictly after **15 minutes**.
   - Sessions expire after **7 days** (`expires_at`). Expired sessions return `401 Unauthorized`.
3. **Secure Session Cookies**:
   - Sessions issue a 7-day secure HTTP-only cookie (`nexus_session`; `SameSite=Lax; Path=/; HttpOnly`).
4. **Session Invalidation**:
   - `/api/auth/logout` revokes the session in D1 `sessions` table and deletes the session cookie.
5. **Server-Side Authorization**:
   - Authorization middleware verifies every protected request on the server (`requireAuth`, `requireAdmin`, `enforceTenantAccess`).
   - Spoofed client headers (`x-role`, `x-client-id`) are ignored; authorization relies strictly on server-validated session records.
6. **No Public Admin Registration**:
   - Admin access is restricted to pre-existing agency accounts seeded in `users` table or created by an existing Agency Admin. Public self-registration as admin is prohibited.
7. **No Production Bypass**:
   - In production (`NODE_ENV === 'production'`), development email capture helpers are disabled.

---

## 3. Production Worker Independent Execution
The production Cloudflare Worker entry point (`src/worker.ts`) operates independently of Express:
- **Entry Point**: `src/worker.ts` exporting `default { fetch: app.fetch }`.
- **D1 Binding**: `c.env.DB` native prepared statements mapped via `getDb(c.env?.DB)`.
- **R2 Binding**: `c.env.STORAGE` configured in `wrangler.json`.
- **Static Assets & Routing**: Hono routes `/api/*` requests to edge handlers; SPA index and static assets are served from `/dist`.
- **Worker Bundle Build**: Executed via `npm run build:worker` (`dist/worker.js`).

---

## 4. Automated Security Test Metrics (`npm test`)
```
✓ 1. System Health & DB Migration Verification (2 tests)
  ✓ should return system health status and database connectivity
  ✓ should verify initial DB tables are created by migrations
✓ 2. Authentication, Single-Use & Expiration Security (5 tests)
  ✓ should request a magic link and enforce single-use token verification
  ✓ EXPIRED MAGIC LINK SECURITY: should reject expired magic link tokens
  ✓ EXPIRED SESSION SECURITY: should reject requests with expired sessions
  ✓ UNAUTHENTICATED ACCESS SECURITY: should reject unauthenticated requests to protected endpoints
  ✓ should reject invalid or malformed magic link token
✓ 3. Admin Role Authorization & Client Restriction (2 tests)
  ✓ should allow admin to list clients and create new clients
  ✓ CLIENT ACCESS RESTRICTION: should reject client users from accessing all admin endpoints
✓ 4. Multi-Tenant Isolation Enforcement (CRITICAL) (7 tests)
  ✓ Client A should read Client A websites
  ✓ Client B should read Client B websites
  ✓ TENANT ISOLATION: Client A MUST NOT be able to access Client B website details
  ✓ TENANT ISOLATION: Client A MUST NOT be able to request Client B organization data by passing client_id
  ✓ TENANT ISOLATION: Client A MUST NOT be able to register a domain under Client B ID
  ✓ SERVER-SIDE AUTHORIZATION: Header spoofing attempts must be ignored and blocked
  ✓ should verify audit log captures blocked tenant violation attempts

Test Files:  1 passed (1)
Tests:       16 passed (16)
```

---

## 5. Remaining Manual Setup Requirements for Cloudflare Production
1. **Provision D1 Database**: `npx wrangler d1 create nexus_agency_db`
2. **Set `wrangler.json` Database ID**: Update `database_id` placeholder with returned Cloudflare D1 UUID.
3. **Execute Remote D1 Migrations**: `npx wrangler d1 migrations apply nexus_agency_db --remote`
4. **Provision R2 Storage Bucket**: `npx wrangler r2 bucket create nexus-agency-assets`
5. **Deploy Worker**: `npx wrangler deploy`

## Stage 2 Authentication Remediation (Preview Registration & Session Hardening)

- Preview test registration now uses `POST /api/dev/register-test-client`. It is disabled whenever the runtime is production, accepts an email only, always creates a `client` role (never an admin), provisions a dedicated client tenant, and applies IP/email rate limits. Existing client accounts are idempotent; conflicting admin/unlinked accounts are rejected.
- The legacy `/api/dev/seed-test-user` endpoint remains admin-only and must not be used for public client registration.
- New session credentials are stored as SHA-256 hashes. Existing plaintext session rows are upgraded to hashes on successful use, preserving active sessions during migration. Logout accepts both formats during the transition.
- Magic-link verification no longer returns the session credential in JSON. The browser receives it only through the HttpOnly cookie; the session endpoint returns metadata without the credential.
- New emailed magic links place their one-time token in the URL fragment (`/login#token=...`), which browsers do not send to the web server in the HTTP request or referrer. The login page removes the token from browser history before verification and still accepts older query-string links.
- Preview email links use the actual forwarded browser origin rather than a potentially stale configured preview URL. HTTPS previews receive Secure cookies; production always enforces Secure cookies.
- API auth responses include `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Production detection treats `NODE_ENV=production` as a hard safety override.

**Deployment note:** These changes cannot override a hosting-platform/WAF 403 generated before the Express/Hono application receives the request. The UI now distinguishes HTML responses from application JSON and displays an upstream request identifier when available. If the verification request still returns an HTML 403 after deploying this branch, inspect the preview host's request/security logs: an absent `x-request-id` strongly suggests the rejection occurred before `server.ts`.
