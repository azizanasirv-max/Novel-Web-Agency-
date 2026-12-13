import { app } from './backend/app';
import { getDb } from './backend/db';
import { cleanupExpiredRateLimits } from './backend/rateLimiter';

const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch] || ch));

function renderWebsite(website: any): Response {
  let content: any = {};
  try { content = JSON.parse(website.config_json || '{}'); } catch { content = {}; }
  const name = escapeHtml(content.business_name || website.name);
  const tagline = escapeHtml(content.tagline || 'A better way to serve your customers.');
  const intro = escapeHtml(content.intro || '');
  const about = escapeHtml(content.about || '');
  const phone = escapeHtml(content.phone || '');
  const email = escapeHtml(content.email || '');
  const address = escapeHtml(content.address || '');
  const socialProfile = content.business_profile && typeof content.business_profile === 'object' ? content.business_profile : {};
  const bookingProfile = socialProfile;
  const bookingChannel = ['whatsapp','whatsapp_business','telegram','phone','email'].includes(bookingProfile.booking_notification_channel) ? bookingProfile.booking_notification_channel : 'whatsapp';
  const bookingPhone = String(bookingProfile.booking_whatsapp_phone || content.phone || '').replace(/[^0-9+]/g, '');
  const bookingTelegram = String(bookingProfile.booking_telegram_username || '').replace(/^@/, '').replace(/[^a-zA-Z0-9_]/g, '');
  const bookingContactConfig = JSON.stringify({ channel: bookingChannel, phone: bookingPhone, telegram: bookingTelegram }).replace(/</g, '\\u003c');
  const socialLinks = [
    ['Facebook', socialProfile.facebook_url, /^https?:\/\/(?:www\.)?facebook\.com\//i],
    ['Instagram', socialProfile.instagram_url, /^https?:\/\/(?:www\.)?instagram\.com\//i],
    ['TikTok', socialProfile.tiktok_url, /^https?:\/\/(?:www\.)?tiktok\.com\//i],
    ['YouTube', socialProfile.youtube_url, /^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i],
    ['LinkedIn', socialProfile.linkedin_url, /^https?:\/\/(?:www\.)?linkedin\.com\//i]
  ].filter((item:any) => typeof item[1] === 'string' && item[2].test(item[1])).map((item:any) =>
    '<a href="' + escapeHtml(item[1]) + '" target="_blank" rel="noopener noreferrer">' + item[0] + '</a>'
  ).join(' · ');

  const color = /^#[0-9a-fA-F]{6}$/.test(content.primary_color || '') ? content.primary_color : '#315f4b';
  const previewFields = website.preview_build_id && website.preview_key ? '<input type="hidden" name="preview_build_id" value="' + escapeHtml(website.preview_build_id) + '"><input type="hidden" name="preview_key" value="' + escapeHtml(website.preview_key) + '">' : '';
  const hero = content.hero_asset_id ? '<img class="hero-image" src="/media/' + encodeURIComponent(content.hero_asset_id) + '" alt="' + name + '">' : '';
  const services = Array.isArray(content.services) ? content.services.slice(0, 20).map((service: any) =>
    '<article class="service"><h3>' + escapeHtml(service.name) + '</h3><p>' + escapeHtml(service.description) + '</p><strong>' + escapeHtml(service.price) + '</strong></article>'
  ).join('') : '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${intro.slice(0,155)}"><title>${name}</title>
<style>
:root{--brand:${color};--ink:#1e2c25;--muted:#68766e;--paper:#f7f8f5}*{box-sizing:border-box}body{margin:0;color:var(--ink);font:16px/1.65 Inter,ui-sans-serif,system-ui,sans-serif;background:white}.wrap{max-width:1120px;margin:auto;padding:22px}.nav{display:flex;justify-content:space-between;align-items:center;padding:14px 0}.brand{font-weight:800;font-size:18px}.nav a,.cta{background:var(--brand);color:white;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700}.hero{margin:26px 0 52px;padding:clamp(32px,7vw,76px);background:var(--paper);border-radius:20px}.hero h1{font-size:clamp(36px,6vw,66px);line-height:1.08;max-width:800px;margin:0 0 18px}.hero p{max-width:690px;color:var(--muted)}.hero-image{display:block;width:100%;max-height:390px;object-fit:cover;border-radius:14px;margin-top:24px}.section{padding:16px 0 48px}.services{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.service{border:1px solid #e4e9e3;border-radius:14px;padding:22px}.service h3{margin:0 0 8px}.service p{color:var(--muted)}.service strong{color:var(--brand)}.about{max-width:760px}.contact{background:var(--paper);padding:28px;border-radius:16px}.contact form{max-width:620px}.contact input,.contact textarea{width:100%;padding:13px;border:1px solid #dce3dc;border-radius:8px;font:inherit;margin:6px 0 12px}.contact textarea{min-height:120px}.contact button{border:0;border-radius:8px;padding:13px 20px;background:var(--brand);color:white;font-weight:700}.foot{border-top:1px solid #e5eae4;margin-top:55px;padding:20px 0;color:var(--muted)}.social-links{margin:8px 0 0}.social-links a{color:var(--brand);font-weight:650;text-decoration:none;margin-right:12px}@media(max-width:720px){.services{grid-template-columns:1fr}.wrap{padding:14px}.hero{margin-top:18px}}
</style></head><body><main class="wrap"><header class="nav"><div class="brand">${name}</div><nav><a href="#booking">Book</a> <a href="#contact">Contact</a></nav></header>
<section class="hero"><h1>${tagline}</h1><p>${intro}</p>${hero}<p><a class="cta" href="#services">Explore services</a></p></section>
<section id="services" class="section"><h2>Services</h2><div class="services">${services || '<p>Contact us to learn more about our services.</p>'}</div></section>
<section class="section about"><h2>About</h2><p>${about}</p></section>
<section id="booking" class="section contact"><h2>Request an appointment</h2><p>Choose a preferred date and time. The business will confirm your booking.</p><div id="booking-contact" style="margin:12px 0"></div><form id="booking-form"><label>Your name<input name="name" maxlength="100" required></label><label>Phone<input name="phone" maxlength="50" required></label><label>Email (optional)<input name="email" type="email" maxlength="180"></label><label>Service<input name="service" maxlength="120"></label><label>Preferred date<input name="date" type="date" required></label><label>Preferred time<input name="time" type="time" required></label><label>Additional details<textarea name="notes" maxlength="1200"></textarea></label><input name="website_url" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">${previewFields}<button type="submit">Request booking</button> <span id="booking-result" role="status"></span></form></section>
<section id="contact" class="section contact"><h2>Request a free estimate or send an enquiry</h2><p>Tell us what you need. The business will contact you using the details below.</p><p>${phone}${email ? ' · ' + email : ''}${address ? ' · ' + address : ''}</p>
<form id="enquiry"><label>Your name<input name="name" maxlength="100" required></label><label>Phone<input name="phone" maxlength="50" required></label><label>Email (optional)<input name="email" type="email" maxlength="180"></label><label>Service<input name="service" maxlength="120"></label><label>Message<textarea name="message" minlength="8" maxlength="2000" required></textarea></label><input name="website_url" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">${previewFields}<button type="submit">Send enquiry</button> <span id="result" role="status"></span></form></section>
<footer class="foot">© ${new Date().getFullYear()} ${name}${socialLinks ? '<p class="social-links">' + socialLinks + '</p>' : ''}</footer></main>
<script>window.__bookingContact=${bookingContactConfig};</script>\n<script>document.getElementById('booking-form').addEventListener('submit',async function(ev){ev.preventDefault();const form=ev.currentTarget;const result=document.getElementById('booking-result');result.textContent='Sending…';try{const response=await fetch('/api/public/websites/${encodeURIComponent(website.id)}/bookings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});const data=await response.json();if(!response.ok)throw new Error(data.message||'Could not request booking');result.textContent=data.message||'Booking request received.';const contact=document.getElementById('booking-contact');if(contact){contact.innerHTML='';const cfg=window.__bookingContact||{};let href='',label='';const digits=String(cfg.phone||'').replace(/\\D/g,'');if((cfg.channel==='whatsapp'||cfg.channel==='whatsapp_business')&&digits){const msg='Hello, I submitted an appointment request. Booking reference: '+(data.booking_id||'')+'. Please confirm my appointment.';href='https://wa.me/'+digits+'?text='+encodeURIComponent(msg);label=cfg.channel==='whatsapp_business'?'Contact on WhatsApp Business':'Contact on WhatsApp'}else if(cfg.channel==='telegram'&&cfg.telegram){href='https://t.me/'+cfg.telegram;label='Contact on Telegram'}else if(cfg.channel==='phone'&&cfg.phone){href='tel:'+cfg.phone;label='Call the business'}else if(cfg.phone){href='https://wa.me/'+digits;label='Contact the business on WhatsApp'}if(href){const link=document.createElement('a');link.href=href;link.target=href.startsWith('https:')?'_blank':'_self';link.rel='noopener noreferrer';link.textContent=label;link.className='cta';contact.appendChild(link)}}form.reset()}catch(error){result.textContent=error.message||'Please try again.'}});</script>
<script>document.getElementById('enquiry').addEventListener('submit',async function(ev){ev.preventDefault();const form=ev.currentTarget;const result=document.getElementById('result');result.textContent='Sending…';try{const response=await fetch('/api/public/websites/${encodeURIComponent(website.id)}/enquiries',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});const data=await response.json();if(!response.ok)throw new Error(data.message||'Could not send enquiry');result.textContent='Thank you. Your enquiry has been sent.';form.reset()}catch(error){result.textContent=error.message||'Please try again.'}});</script></body></html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=60',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    }
  });
}

export default {
  async fetch(request: Request, env: any, ctx: any): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // NVIDIA API proxy: the API key is a Worker secret and never reaches the browser.
    if (pathname === '/api/nvidia/models' || pathname === '/api/nvidia/chat') {
      const allowedOrigin = 'https://azizanasirv-max.github.io';
      const origin = request.headers.get('Origin') || '';
      const cors = {
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Vary': 'Origin',
        'Cache-Control': 'no-store'
      };
      if (origin !== allowedOrigin) return Response.json({ error: 'Origin not allowed' }, { status: 403 });
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (!env?.NVIDIA_API_KEY) return Response.json({ error: 'NVIDIA API is not configured on the server.' }, { status: 503, headers: cors });

      const now = Date.now();
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const buckets = (globalThis as any).__nvidiaBuckets || ((globalThis as any).__nvidiaBuckets = new Map());
      const bucket = buckets.get(ip);
      if (!bucket || now - bucket.started >= 60000) buckets.set(ip, { started: now, count: 1 });
      else if (bucket.count >= 12) return Response.json({ error: 'Rate limit reached. Wait one minute.' }, { status: 429, headers: cors });
      else bucket.count++;
      if (buckets.size > 4000) for (const [key, value] of buckets) if (now - value.started > 120000) buckets.delete(key);

      if (pathname.endsWith('/models')) {
        if (request.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: cors });
        const upstream = await fetch('https://integrate.api.nvidia.com/v1/models', {
          headers: { 'Authorization': 'Bearer ' + env.NVIDIA_API_KEY, 'Accept': 'application/json' }
        });
        const payload = await upstream.json().catch(() => ({}));
        if (!upstream.ok) return Response.json({ error: 'NVIDIA model catalogue unavailable.' }, { status: 502, headers: cors });
        const models = Array.isArray(payload?.data) ? payload.data.map((m: any) => ({ id: String(m.id || '') })).filter((m: any) => m.id) : [];
        return Response.json({ data: models }, { headers: cors });
      }

      if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: cors });
      const body = await request.json().catch(() => null) as any;
      if (!body || typeof body.model !== 'string' || !Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 24) {
        return Response.json({ error: 'Invalid chat request.' }, { status: 400, headers: cors });
      }
      const messages = body.messages.map((m: any) => ({
        role: ['system', 'user', 'assistant'].includes(m?.role) ? m.role : 'user',
        content: typeof m?.content === 'string' ? m.content.slice(0, 12000) : ''
      }));
      if (messages.some((m: any) => !m.content.trim()) || messages.reduce((n: number, m: any) => n + m.content.length, 0) > 24000) {
        return Response.json({ error: 'Message content is empty or too long.' }, { status: 400, headers: cors });
      }
      const upstream = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + env.NVIDIA_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: body.model, messages,
          temperature: typeof body.temperature === 'number' ? Math.max(0, Math.min(1, body.temperature)) : 0.7,
          max_tokens: typeof body.max_tokens === 'number' ? Math.max(1, Math.min(2048, Math.floor(body.max_tokens))) : 1024,
          stream: false
        })
      });
      const payload = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const message = typeof payload?.error?.message === 'string' ? payload.error.message.slice(0, 400) : 'NVIDIA request failed.';
        return Response.json({ error: message }, { status: upstream.status >= 500 ? 502 : upstream.status, headers: cors });
      }
      return Response.json(payload, { headers: cors });
    }

    if (pathname.startsWith('/api/')) return app.fetch(request, env, ctx);

    if (pathname.startsWith('/media/')) {
      const id = decodeURIComponent(pathname.slice('/media/'.length));
      try {
        const db = getDb(env?.DB);
        const asset = await db.queryFirst<any>('SELECT content_type, object_key, data_base64, imagekit_url FROM website_assets WHERE id = ?', [id]);
        if (!asset) return new Response('Not found', { status: 404 });
        if (asset.imagekit_url) {
          const upstream = await fetch(asset.imagekit_url, { headers: { 'accept': 'image/avif,image/webp,image/*' } });
          if (!upstream.ok || !upstream.body) return new Response('Asset unavailable', { status: 502 });
          return new Response(upstream.body, { headers: { 'content-type': asset.content_type || upstream.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } });
        }
        if (asset.object_key && env?.STORAGE) {
          const object = await env.STORAGE.get(asset.object_key);
          if (!object) return new Response('Not found', { status: 404 });
          return new Response(object.body, { headers: { 'content-type': asset.content_type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } });
        }
        if (asset.data_base64) {
          const bytes = Uint8Array.from(atob(asset.data_base64), ch => ch.charCodeAt(0));
          return new Response(bytes, { headers: { 'content-type': asset.content_type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } });
        }
      } catch (error) {
        console.error('[ASSET_READ]', error);
        return new Response('Asset unavailable', { status: 503 });
      }
      return new Response('Not found', { status: 404 });
    }

    // Standalone website-preview renderer. This route is deliberately outside the SPA
    // and uses ?key=, never ?token=, so it cannot be mistaken for a login invitation.
    if (pathname.startsWith('/preview-site/')) {
      const buildId = decodeURIComponent(pathname.slice('/preview-site/'.length)).replaceAll('/', '');
      const previewKey = url.searchParams.get('key') || '';
      if (!buildId || !previewKey || previewKey.length > 128 || url.searchParams.has('token')) {
        return new Response('Preview link is invalid.', { status: 404, headers: { 'cache-control': 'no-store' } });
      }
      try {
        const db = getDb(env?.DB);
        const build = await db.queryFirst<any>(
          "SELECT id, website_id, snapshot_json, preview_token_hash, preview_expires_at, status FROM website_builds WHERE id = ?",
          [buildId]
        );
        const expiry = new Date(build?.preview_expires_at || 0).getTime();
        if (!build || ['failed', 'superseded'].includes(build.status) || !build.snapshot_json || !Number.isFinite(expiry) || expiry <= Date.now()) {
          return new Response('This website preview is no longer available.', { status: 404, headers: { 'cache-control': 'no-store' } });
        }
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(previewKey));
        const keyHash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
        if (!build.preview_token_hash || keyHash !== build.preview_token_hash) {
          return new Response('This website preview link is invalid.', { status: 404, headers: { 'cache-control': 'no-store' } });
        }
        const website = await db.queryFirst<any>('SELECT id, name, slug FROM websites WHERE id = ?', [build.website_id]);
        if (!website) return new Response('Website preview not found.', { status: 404, headers: { 'cache-control': 'no-store' } });
        const preview = renderWebsite({ ...website, config_json: build.snapshot_json, status: 'preview', preview_build_id: buildId, preview_key: previewKey });
        const headers = new Headers(preview.headers);
        headers.set('cache-control', 'no-store, max-age=0');
        headers.set('referrer-policy', 'no-referrer');
        headers.set('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        return new Response(preview.body, { status: preview.status, headers });
      } catch (error) {
        console.error('[WEBSITE_PREVIEW_V2]', error);
        return new Response('Website preview is temporarily unavailable.', { status: 503, headers: { 'cache-control': 'no-store' } });
      }
    }

    if (pathname === '/.well-known/novel-web-agency-domain-check') {
      try {
        const db = getDb(env?.DB);
        const domain = await db.queryFirst<any>("SELECT id, website_id FROM domains WHERE LOWER(domain_name) = ? AND status IN ('dns_verification','active')", [url.hostname.toLowerCase()]);
        if (!domain) return Response.json({ error: 'Domain not provisioned' }, { status: 404 });
        return Response.json({ domain_id: domain.id, website_id: domain.website_id }, { headers: { 'cache-control': 'no-store' } });
      } catch (error) {
        return new Response('Domain verification unavailable', { status: 503 });
      }
    }

    const hostname = url.hostname.toLowerCase();
    const isPreviewPath = pathname.startsWith('/site/');
    try {
      const db = getDb(env?.DB);
      let website: any = null;
      if (isPreviewPath) {
        const slug = decodeURIComponent(pathname.slice('/site/'.length)).replaceAll('/', '');
        website = await db.queryFirst<any>("SELECT * FROM websites WHERE slug = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", [slug]);
      } else {
        website = await db.queryFirst<any>(
          "SELECT w.* FROM domains d JOIN websites w ON w.id = d.website_id WHERE LOWER(d.domain_name) = ? AND d.status = 'active' AND w.status = 'active' LIMIT 1",
          [hostname]
        );
      }
      if (website) return renderWebsite(website);
    } catch (error) {
      console.error('[PUBLIC_WEBSITE]', error);
      return new Response('Website temporarily unavailable', { status: 503 });
    }

    if (env?.ASSETS) return env.ASSETS.fetch(request);
    return app.fetch(request, env, ctx);
  },

  async scheduled(event: any, env: any, ctx: any): Promise<void> {
    if (env?.DB) {
      try {
        const db = getDb(env.DB);
        const deleted = await cleanupExpiredRateLimits(db);
        console.log(`[WORKER_MAINTENANCE] Scheduled cleanup purged ${deleted} expired rate limit entries.`);
      } catch (err) {
        console.error('[WORKER_MAINTENANCE] Scheduled cleanup failed:', err);
      }
    }
  }
};
