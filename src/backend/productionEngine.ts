import { Hono } from 'hono';
import { getDb } from './db';
import { Env, requireAdmin, requireAuth } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import { registerSourceEngineRoutes } from './sourceEngine';
import { notifyWebsiteOwner } from './notifications';

const MAX_SNAPSHOT_BYTES = 64 * 1024;
const PREVIEW_TTL_MS = 5 * 24 * 60 * 60 * 1000;

function publicAppOrigin(configured?: string): string {
  const fallback = 'https://novel-web-agency.aziza-naser-et.workers.dev';
  try {
    const url = new URL(configured || fallback);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || host.endsWith('.weekend.dev') || host.endsWith('.googleusercontent.com') || host.endsWith('.webcontainer-api.io')) return fallback;
    return url.origin;
  } catch {
    return fallback;
  }
}


function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, '0')).join('');
}
async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
}
function validateSnapshot(raw: string): { snapshot: Record<string, any> | null; checks: any[]; error?: string } {
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes > MAX_SNAPSHOT_BYTES) return { snapshot: null, checks: [], error: 'Website content exceeds the 64 KB build snapshot limit.' };
  let snapshot: any;
  try { snapshot = JSON.parse(raw || '{}'); } catch { return { snapshot: null, checks: [], error: 'Website content is not valid JSON.' }; }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return { snapshot: null, checks: [], error: 'Website content must be a JSON object.' };
  const allowedTemplates = ['clinic','beauty','home_service','hospitality','professional'];
  const boundedArray = (value:any, maximum:number) => !Array.isArray(value) || value.length <= maximum;
  const safeText = (value:any, maximum:number) => value === undefined || value === null || (typeof value === 'string' && value.length <= maximum);
  const services = Array.isArray(snapshot.services) ? snapshot.services : [];
  const team = snapshot.team ?? snapshot.doctors;
  const checks = [
    { name: 'valid_content_schema', passed: true },
    { name: 'snapshot_size', passed: true, bytes },
    { name: 'business_name', passed: typeof snapshot.business_name === 'string' && snapshot.business_name.trim().length > 0 },
    { name: 'supported_template', passed: snapshot.template === undefined || allowedTemplates.includes(snapshot.template) },
    { name: 'service_limit', passed: boundedArray(services, 24) && services.every((x:any)=>x && safeText(x.name,160) && safeText(x.description,1200) && safeText(x.price,80)) },
    { name: 'team_limit', passed: boundedArray(team, 16) && (!Array.isArray(team) || team.every((x:any)=>x && safeText(x.name,160) && safeText(x.role,160) && safeText(x.specialty,160) && safeText(x.bio,1200))) },
    { name: 'gallery_limit', passed: boundedArray(snapshot.gallery, 18) },
    { name: 'hours_limit', passed: boundedArray(snapshot.hours, 7) },
    { name: 'testimonials_limit', passed: boundedArray(snapshot.testimonials, 8) },
    { name: 'safe_primary_color', passed: !snapshot.primary_color || /^#[0-9a-fA-F]{6}$/.test(snapshot.primary_color) },
    { name: 'safe_accent_color', passed: !snapshot.accent_color || /^#[0-9a-fA-F]{6}$/.test(snapshot.accent_color) },
    { name: 'whatsapp_number', passed: !snapshot.whatsapp || (typeof snapshot.whatsapp === 'string' && /^[+0-9 ()-]{7,24}$/.test(snapshot.whatsapp)) },
    { name: 'language', passed: !snapshot.language || ['en','am'].includes(snapshot.language) },
    { name: 'safe_maps_url', passed: !snapshot.google_maps_url || (typeof snapshot.google_maps_url === 'string' && /^https:\/\/(www\.)?google\.[^/]+\/maps(?:\/|\?|$)/i.test(snapshot.google_maps_url)) }
  ];
  if (checks.some(check => !check.passed)) return { snapshot: null, checks, error: 'Website validation failed. Correct the failed checks before creating a preview.' };
  return { snapshot, checks };
}

export function registerProductionEngineRoutes(app: Hono<Env>) {
  // Keep the isolated build/provisioning backend; the production UI no longer exposes source editing.
  registerSourceEngineRoutes(app);
  app.get('/api/admin/websites/:id/builds', requireAdmin, async c => {
    const db = getDb(c.env?.DB);
    const website = await db.queryFirst<any>('SELECT id FROM websites WHERE id = ?', [c.req.param('id')]);
    if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
    const builds = await db.query<any>('SELECT id, website_id, client_id, build_number, source_hash, status, test_results_json, internal_approved_at, client_approved_at, published_at, preview_expires_at, created_at, updated_at FROM website_builds WHERE website_id = ? ORDER BY build_number DESC', [website.id]);
    return c.json({ builds });
  });

  app.get('/api/portal/websites/:id/builds', requireAuth, async c => {
    const user = c.get('user');
    if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden' }, 403);
    const db = getDb(c.env?.DB);
    const website = await db.queryFirst<any>('SELECT id FROM websites WHERE id = ? AND client_id = ?', [c.req.param('id'), user.client_id]);
    if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
    const builds = await db.query<any>('SELECT id, build_number, source_hash, status, test_results_json, internal_approved_at, client_approved_at, published_at, preview_expires_at, created_at FROM website_builds WHERE website_id = ? AND client_id = ? ORDER BY build_number DESC LIMIT 10', [website.id, user.client_id]);
    return c.json({ builds });
  });

  app.post('/api/admin/websites/:id/builds/:buildId/preview-link', requireAdmin, async c => {
    const db = getDb(c.env?.DB);
    const build = await db.queryFirst<any>('SELECT * FROM website_builds WHERE id = ? AND website_id = ?', [c.req.param('buildId'), c.req.param('id')]);
    if (!build) return c.json({ error: 'Not Found', message: 'Build not found.' }, 404);
    if (build.status === 'superseded' || build.status === 'failed') return c.json({ error: 'Gone', message: 'This build preview has been superseded. Create a new build.' }, 410);

    // Preview URLs must always target the Worker receiving this admin request.
    // APP_URL may be overridden by preview/development environments and must
    // never send production preview links to an unrelated host.
    const base = publicAppOrigin(c.env?.APP_URL);
    const now = new Date().toISOString();
    const website = await db.queryFirst<any>('SELECT preview_url FROM websites WHERE id = ?', [build.website_id]);
    const currentExpiry = new Date(build.preview_expires_at || 0).getTime();
    const storedUrl = typeof website?.preview_url === 'string' ? website.preview_url : '';
    let existingToken = '';
    try {
      const parsed = new URL(storedUrl);
      if (parsed.pathname === '/preview-site/' + encodeURIComponent(build.id)) existingToken = parsed.searchParams.get('key') || '';
    } catch {
      existingToken = '';
    }

    // Reuse a still-valid token so refreshing, reopening, or resending a
    // preview does not invalidate a link already delivered to the client.
    if (existingToken && currentExpiry > Date.now() && await sha256(existingToken) === build.preview_token_hash) {
      const stableUrl = base + '/preview-site/' + encodeURIComponent(build.id) + '?key=' + encodeURIComponent(existingToken);
      if (storedUrl !== stableUrl) {
        await db.execute('UPDATE websites SET preview_url = ?, updated_at = ? WHERE id = ?', [stableUrl, now, build.website_id]);
      }
      return c.json({ success: true, preview_url: stableUrl, expires_at: build.preview_expires_at, reused: true });
    }

    const token = randomToken();
    const expiresAt = new Date(Date.now() + PREVIEW_TTL_MS).toISOString();
    await db.execute('UPDATE website_builds SET preview_token_hash = ?, preview_expires_at = ?, updated_at = ? WHERE id = ?', [await sha256(token), expiresAt, now, build.id]);
    const previewUrl = base + '/preview-site/' + encodeURIComponent(build.id) + '?key=' + token;
    await db.execute('UPDATE websites SET preview_url = ?, updated_at = ? WHERE id = ?', [previewUrl, now, build.website_id]);
    return c.json({ success: true, preview_url: previewUrl, expires_at: expiresAt, reused: false });
  });

  app.post('/api/admin/websites/:id/builds', requireAdmin, async c => {
    const db = getDb(c.env?.DB);
    const website = await db.queryFirst<any>('SELECT * FROM websites WHERE id = ?', [c.req.param('id')]);
    if (!website) return c.json({ error: 'Not Found', message: 'Website not found.' }, 404);
    const raw = typeof website.config_json === 'string' ? website.config_json : '{}';
    const validation = validateSnapshot(raw);
    if (!validation.snapshot) return c.json({ error: 'Build Validation Failed', message: validation.error, checks: validation.checks }, 422);
    // Only agency-approved assets enter an immutable production snapshot.
    const approvedMedia=await db.query<any>('SELECT id,file_name,content_type,byte_size,imagekit_url AS url,created_at FROM website_assets WHERE client_id=? AND website_id=? AND approval_status=? ORDER BY created_at DESC LIMIT 40',[website.client_id,website.id,'approved']);
    const catalogServices=await db.query<any>('SELECT name,description,price_label AS price,duration_minutes,category FROM website_service_catalog WHERE client_id=? AND website_id=? AND is_active=1 ORDER BY sort_order,name LIMIT 20',[website.client_id,website.id]);
    const staffDirectory=await db.query<any>('SELECT id,name,role FROM website_staff WHERE client_id=? AND website_id=? AND is_active=1 ORDER BY name',[website.client_id,website.id]);
    const staffAvailability=await db.query<any>('SELECT staff_id,weekday,start_time,end_time FROM website_staff_availability WHERE client_id=? AND website_id=? AND is_available=1 ORDER BY weekday,start_time',[website.client_id,website.id]);
    const snapshot=validation.snapshot;
    if(catalogServices.length)snapshot.services=catalogServices;
    snapshot.business_operations={booking:{endpoint:'/api/public/websites/'+website.id+'/bookings',mode:'native-unless-external-provider-configured'},enquiries:{endpoint:'/api/public/websites/'+website.id+'/enquiries',mode:'native'},estimates:{endpoint:'/api/public/websites/'+website.id+'/estimates',mode:'native-unless-external-provider-configured'},service_catalog:catalogServices,staff:staffDirectory,staff_availability:staffAvailability};
    snapshot.media_library=approvedMedia;
    const selectedHero=approvedMedia.find((asset:any)=>/hero|banner|cover|header/i.test(asset.file_name))||approvedMedia[0];
    if(!snapshot.hero_asset_id||!approvedMedia.some((asset:any)=>asset.id===snapshot.hero_asset_id))snapshot.hero_asset_id=selectedHero?.id||null;
    if(approvedMedia.length>0)snapshot.selected_media_ids=Array.isArray(snapshot.selected_media_ids)?snapshot.selected_media_ids.filter((id:string)=>approvedMedia.some((asset:any)=>asset.id===id)):approvedMedia.slice(0,8).map((asset:any)=>asset.id);
    const latest = await db.queryFirst<any>('SELECT MAX(build_number) AS latest FROM website_builds WHERE website_id = ?', [website.id]);
    const buildNumber = Number(latest?.latest || 0) + 1;
    const id = 'build-' + crypto.randomUUID();
    const token = randomToken();
    const tokenHash = await sha256(token);
    const sourceHash = await sha256(JSON.stringify(snapshot));
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString();
    const snapshotJson = JSON.stringify(snapshot);
    // Preview links must use the canonical production app origin, not the
    // host of a temporary editor/browser preview request.
    const base = publicAppOrigin(c.env?.APP_URL);
    const previewUrl = base + '/preview-site/' + encodeURIComponent(id) + '?key=' + token;
    const tests = { engine: 'nexus-managed-runtime-v1', mode: 'worker-rendered-snapshot', checks: validation.checks, media: { approved_assets_included: approvedMedia.length, selected_hero_asset_id: snapshot.hero_asset_id || null }, note: 'These checks validate the current managed website content renderer. They do not compile arbitrary source code or test arbitrary third-party APIs.' };
    await db.execute("UPDATE website_builds SET status = 'superseded', updated_at = ? WHERE website_id = ? AND status IN ('ready','client_review','approved')", [createdAt, website.id]);
    await db.execute('INSERT INTO website_builds (id, website_id, client_id, build_number, source_hash, snapshot_json, status, preview_token_hash, preview_expires_at, test_results_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, website.id, website.client_id, buildNumber, sourceHash, snapshotJson, 'ready', tokenHash, expiresAt, JSON.stringify(tests), c.get('user').id, createdAt, createdAt]);
    await db.execute("UPDATE websites SET approval_status = 'not_ready', approved_at = NULL, preview_url = ?, updated_at = ? WHERE id = ?", [previewUrl, createdAt, website.id]);
    await logAuditEvent(db, c.get('user').id, website.client_id, 'WEBSITE_BUILD_CREATED', 'WEBSITE_BUILD', id, { build_number: buildNumber, source_hash: sourceHash }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, build: { id, build_number: buildNumber, source_hash: sourceHash, status: 'ready', expires_at: expiresAt, tests }, preview_url: previewUrl, preview_token_delivery: 'This link is shown once. Copy it and share it securely; only its hash is stored.', next_step: 'Review this preview, then approve this exact build internally.' }, 201);
  });

  app.post('/api/admin/websites/:id/builds/:buildId/internal-approve', requireAdmin, async c => {
    const db = getDb(c.env?.DB);
    const build = await db.queryFirst<any>('SELECT * FROM website_builds WHERE id = ? AND website_id = ?', [c.req.param('buildId'), c.req.param('id')]);
    if (!build) return c.json({ error: 'Not Found', message: 'Build not found.' }, 404);
    if (build.status !== 'ready') return c.json({ error: 'Conflict', message: 'Only a ready build can receive internal approval.' }, 409);
    const body=await c.req.json().catch(()=>({}));
    const selectedClientId=typeof body.client_id==='string'?body.client_id:'';
    if(!selectedClientId)return c.json({error:'Client Selection Required',message:'Choose the client account that should receive this preview.'},400);
    if(selectedClientId!==build.client_id)return c.json({error:'Client Mismatch',message:'This website build can only be sent to the client tenant that owns the website.'},403);
    const latest = await db.queryFirst<any>('SELECT id FROM website_builds WHERE website_id = ? ORDER BY build_number DESC LIMIT 1', [build.website_id]);
    if (latest?.id !== build.id) return c.json({ error: 'Conflict', message: 'A newer build exists. Review the latest build instead.' }, 409);
    const now = new Date().toISOString();
    // Keep the original build token and URL. Replacing either here made the
    // preview URL returned by build creation fail immediately after approval.
    const previewExpiresAt = build.preview_expires_at;
    const website = await db.queryFirst<any>('SELECT preview_url FROM websites WHERE id = ?', [build.website_id]);
    const previewUrl = website?.preview_url || '';
    if (!previewUrl || new Date(previewExpiresAt).getTime() <= Date.now()) {
      return c.json({ error: 'Preview Expired', message: 'Generate a fresh five-day preview link before approving this build.' }, 409);
    }
    await db.execute("UPDATE website_builds SET status = 'client_review', internal_approved_at = ?, updated_at = ? WHERE id = ? AND status = 'ready'", [now, now, build.id]);
    await db.execute("UPDATE websites SET approval_status = 'review', approved_at = NULL, updated_at = ? WHERE id = ?", [now, build.website_id]);
    await logAuditEvent(db, c.get('user').id, build.client_id, 'WEBSITE_BUILD_INTERNAL_APPROVED', 'WEBSITE_BUILD', build.id, { source_hash: build.source_hash, preview_expires_at: previewExpiresAt }, c.req.header('cf-connecting-ip') || null);
    await notifyWebsiteOwner(db,c.env,build.client_id,build.website_id,'Your website preview is ready to review','Your website preview has passed Novel Web Agency internal review and is now available in your private client workspace. Sign in to review it and either approve the preview or request changes. Production publishing and domain connection remain separate steps.');
    return c.json({ success: true, status: 'client_review', preview_url: previewUrl, preview_expires_at: previewExpiresAt, message: "Agency approval recorded and this exact preview has been sent to the selected client's private onboarding workspace." });
  });

  app.post('/api/portal/websites/:id/builds/:buildId/client-approve', requireAuth, async c => {
    const user = c.get('user');
    if (user.role !== 'client' || !user.client_id) return c.json({ error: 'Forbidden' }, 403);
    const db = getDb(c.env?.DB);
    const build = await db.queryFirst<any>("SELECT * FROM website_builds WHERE id = ? AND website_id = ? AND client_id = ?", [c.req.param('buildId'), c.req.param('id'), user.client_id]);
    if (!build) return c.json({ error: 'Not Found', message: 'Build not found.' }, 404);
    if (build.status !== 'client_review' || !build.internal_approved_at) return c.json({ error: 'Conflict', message: 'This build has not passed internal review.' }, 409);
    const latest = await db.queryFirst<any>('SELECT id FROM website_builds WHERE website_id = ? ORDER BY build_number DESC LIMIT 1', [build.website_id]);
    if (latest?.id !== build.id) return c.json({ error: 'Conflict', message: 'A newer build exists. This approval cannot be applied to an older build.' }, 409);
    const now = new Date().toISOString();
    await db.execute("UPDATE website_builds SET status = 'approved', client_approved_at = ?, updated_at = ? WHERE id = ? AND status = 'client_review'", [now, now, build.id]);
    await db.execute("UPDATE websites SET approval_status = 'approved', approved_at = ?, updated_at = ? WHERE id = ?", [now, now, build.website_id]);
    await logAuditEvent(db, user.id, user.client_id, 'WEBSITE_BUILD_CLIENT_APPROVED', 'WEBSITE_BUILD', build.id, { source_hash: build.source_hash }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, status: 'approved', message: 'Client approval recorded. Production publishing remains a separate agency action.' });
  });

  app.post('/api/admin/domains/:id/verify', requireAdmin, async c => {
    const db = getDb(c.env?.DB);
    const domain = await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [c.req.param('id')]);
    if (!domain) return c.json({ error: 'Not Found', message: 'Domain request not found.' }, 404);
    const websiteApproval=await db.queryFirst<any>('SELECT approval_status FROM websites WHERE id=? AND client_id=?',[domain.website_id,domain.client_id]);
    if(websiteApproval?.approval_status!=='approved')return c.json({error:'Preview Approval Required',message:'The client must approve the exact website preview before domain verification.'},409);
    const token = c.env?.CF_API_TOKEN;
    const zoneId = c.env?.CF_SAAS_ZONE_ID;
    const target = (c.env?.CF_SAAS_TARGET || c.env?.CF_SAAS_ORIGIN || '').trim().toLowerCase().replace(/\.$/, '');
    if (!token || !zoneId || !target || !domain.cf_custom_hostname_id) return c.json({ error: 'Configuration Required', message: 'Cloudflare for SaaS must be configured and this hostname provisioned first.', required: ['CF_API_TOKEN', 'CF_SAAS_ZONE_ID', 'CF_SAAS_ORIGIN'] }, 409);
    const now = new Date().toISOString();
    const cfResponse = await fetch('https://api.cloudflare.com/client/v4/zones/' + encodeURIComponent(zoneId) + '/custom_hostnames/' + encodeURIComponent(domain.cf_custom_hostname_id), { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
    const cfData: any = await cfResponse.json().catch(() => ({}));
    if (!cfResponse.ok || !cfData.success || !cfData.result) {
      const message = (cfData.errors || []).map((item: any) => item.message).join('; ') || 'Cloudflare custom hostname status could not be retrieved.';
      await db.execute('UPDATE domains SET last_verification_error = ?, last_checked_at = ?, updated_at = ? WHERE id = ?', [message, now, now, domain.id]);
      return c.json({ error: 'Cloudflare Verification Failed', message }, 502);
    }
    const hostname = cfData.result;
    const dnsResponse = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(domain.domain_name) + '&type=CNAME', { headers: { Accept: 'application/dns-json' } });
    const dnsData: any = await dnsResponse.json().catch(() => ({}));
    const cnameAnswers = Array.isArray(dnsData.Answer) ? dnsData.Answer.filter((answer: any) => answer.type === 5).map((answer: any) => String(answer.data || '').toLowerCase().replace(/\.$/, '')) : [];
    const dnsVerified = cnameAnswers.includes(target);
    const hostnameActive = hostname.status === 'active';
    const sslActive = hostname.ssl?.status === 'active';
    if (!dnsVerified || !hostnameActive || !sslActive) {
      const message = !dnsVerified ? 'DNS CNAME does not yet point to the configured Novel Web Agency SaaS target.' : !hostnameActive ? 'Cloudflare has not completed hostname ownership validation.' : 'Cloudflare has not finished issuing and deploying the SSL certificate.';
      const checks = { dns_verified: dnsVerified, observed_cname_targets: cnameAnswers, expected_cname_target: target, cloudflare_hostname_status: hostname.status, cloudflare_ssl_status: hostname.ssl?.status || 'unknown', verification_errors: hostname.verification_errors || [], ssl_validation: hostname.ssl?.validation_records || [], message };
      await db.execute("UPDATE domains SET status = 'dns_verification', cf_ssl_status = ?, last_verification_error = ?, last_checked_at = ?, dns_instructions_json = ?, updated_at = ? WHERE id = ?", [hostname.ssl?.status || 'unknown', message, now, JSON.stringify(checks), now, domain.id]);
      return c.json({ success: false, connected: false, checks }, 409);
    }
    const probe = await fetch('https://' + domain.domain_name + '/.well-known/novel-web-agency-domain-check', { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' }, redirect: 'manual', signal: AbortSignal.timeout(10000) }).catch(() => null);
    const probeData: any = probe ? await probe.json().catch(() => null) : null;
    if (!probe || probe.status !== 200 || probeData?.domain_id !== domain.id || probeData?.website_id !== domain.website_id) {
      const message = 'DNS and Cloudflare SSL are ready, but HTTPS has not reached the intended website on this Worker.';
      await db.execute('UPDATE domains SET cf_ssl_status = ?, last_verification_error = ?, last_checked_at = ?, updated_at = ? WHERE id = ?', [hostname.ssl.status, message, now, now, domain.id]);
      return c.json({ success: false, connected: false, checks: { dns_verified: true, cloudflare_hostname_status: hostname.status, cloudflare_ssl_status: hostname.ssl.status, https_verified: false, message } }, 409);
    }
    await db.execute("UPDATE domains SET status = 'active', cf_ssl_status = ?, dns_verified_at = ?, https_verified_at = ?, last_verification_error = NULL, last_checked_at = ?, updated_at = ? WHERE id = ?", [hostname.ssl.status, now, now, now, now, domain.id]);
    await logAuditEvent(db, c.get('user').id, domain.client_id, 'DOMAIN_CONNECTION_VERIFIED', 'DOMAIN', domain.id, { hostname: domain.domain_name, dns_verified: true, ssl_status: hostname.ssl.status, https_verified: true }, c.req.header('cf-connecting-ip') || null);
    return c.json({ success: true, connected: true, domain: await db.queryFirst<any>('SELECT * FROM domains WHERE id = ?', [domain.id]), checks: { dns_verified: true, cloudflare_hostname_status: hostname.status, cloudflare_ssl_status: hostname.ssl.status, https_verified: true } });
  });
}
