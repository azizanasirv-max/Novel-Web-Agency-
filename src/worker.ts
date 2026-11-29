import { app } from './backend/app';
import { getDb } from './backend/db';
import { cleanupExpiredRateLimits } from './backend/rateLimiter';

const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch] || ch));

function renderWebsite(website: any): Response {
 let c:any={};try{c=JSON.parse(website.config_json||'{}')}catch{}
 const e=(v:any)=>escapeHtml(v), list=(v:any)=>Array.isArray(v)?v:[];
 const tr=(en:string,am:string)=>c.language==='am'?am:en;
 const name=e(c.business_name||website.name), template=['clinic','beauty','home_service','hospitality','professional'].includes(c.template)?c.template:'professional';
 const color=/^#[0-9a-fA-F]{6}$/.test(c.primary_color||'')?c.primary_color:'#245c43', accent=/^#[0-9a-fA-F]{6}$/.test(c.accent_color||'')?c.accent_color:'#d7a85b';
 const phone=String(c.phone||''), wa=String(c.whatsapp||phone).replace(/\D/g,''), address=String(c.address||'');
 const query=encodeURIComponent([c.business_name||website.name,address].filter(Boolean).join(', '));
 const mapUrl=(typeof c.google_maps_url==='string'&&/^https:\/\/(www\.)?google\.[^/]+\/maps(?:\/|\?|$)/i.test(c.google_maps_url))?c.google_maps_url:'https://www.google.com/maps/search/?api=1&query='+query, mapEmbed='https://www.google.com/maps?q='+query+'&output=embed';
 const media=(id:string)=>'/media/'+encodeURIComponent(id);
 const preview=website.preview_build_id&&website.preview_key?'<input type="hidden" name="preview_build_id" value="'+e(website.preview_build_id)+'"><input type="hidden" name="preview_key" value="'+e(website.preview_key)+'">':'';
 const staffOptions=list(c.team||c.doctors).filter((p:any)=>p&&p.staff_id).slice(0,16).map((p:any)=>'<option value="'+e(p.staff_id)+'">'+e(p.name)+'</option>').join('');
 const services=list(c.services).slice(0,24).map((s:any)=>'<article class="card"><h3>'+e(s.name)+'</h3><p>'+e(s.description)+'</p>'+(s.price?'<b>'+e(s.price)+'</b>':'')+'</article>').join('');
 const team=list(c.team||c.doctors).slice(0,16).map((p:any)=>'<article class="person">'+(p.image_asset_id?'<img src="'+media(p.image_asset_id)+'" alt="'+e(p.name)+'">':'')+'<div><h3>'+e(p.name)+'</h3><p>'+e(p.role||p.specialty||'')+'</p><p>'+e(p.bio||'')+'</p></div></article>').join('');
 const gallery=list(c.gallery).slice(0,18).map((g:any)=>{const id=typeof g==='string'?g:g.asset_id;return id?'<img loading="lazy" src="'+media(id)+'" alt="'+e(g.alt||name)+'">':''}).join('');
 const hours=list(c.hours).slice(0,7).map((h:any)=>'<li>'+e(h.day)+' <b>'+e(h.hours)+'</b></li>').join('');
 const testimonials=list(c.testimonials).slice(0,6).map((t:any)=>'<blockquote>'+e(t.text)+'<b>'+e(t.name)+'</b></blockquote>').join('');
 const isBooking=c.booking_enabled!==false&&(template==='clinic'||template==='beauty');
 const hero=c.hero_asset_id?'<img class="hero-img" src="'+media(c.hero_asset_id)+'" alt="'+name+'">':'';
 const whatsapp=wa?'<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/'+encodeURIComponent(wa)+'">WhatsApp</a>':'';
 const booking=isBooking?'<section id="booking" class="section shaded"><h2>'+tr('Book an appointment','ቀጠሮ ይያዙ')+'</h2><form id="booking-form" class="form"><label>'+tr('Name','ስም')+'<input name="name" required maxlength="100"></label><label>'+tr('Phone','ስልክ')+'<input name="phone" required maxlength="50"></label><label>'+tr('Email','ኢሜይል')+'<input name="email" type="email"></label><label>'+tr('Service','አገልግሎት')+'<input name="service"></label>'+(staffOptions?'<label>Preferred specialist<select name="staff_id"><option value="">Any available specialist</option>'+staffOptions+'</select></label>':'')+'<label>'+tr('Date','ቀን')+'<input name="date" type="date" required></label><label>'+tr('Time','ሰዓት')+'<input name="time" type="time" required></label><label>'+tr('Notes','ተጨማሪ መረጃ')+'<textarea name="notes"></textarea></label>'+preview+'<button class="btn">'+tr('Request appointment','ቀጠሮ ይጠይቁ')+'</button><span id="booking-result" role="status"></span></form></section>':'';
 const enquiry='<section id="contact" class="section contact"><div><h2>'+tr('Contact us','ያግኙን')+'</h2><p>'+e(c.contact_intro||'Contact our team for more information.')+'</p><p>'+e(phone)+'</p><p>'+e(address)+'</p><p>'+e(c.email||'')+'</p>'+whatsapp+' <a class="btn" target="_blank" rel="noopener" href="'+e(mapUrl)+'">'+tr('Get directions','አቅጣጫ ያግኙ')+'</a>'+(hours?'<ul>'+hours+'</ul>':'')+'</div><form id="enquiry"><label>Name<input name="name" required maxlength="100"></label><label>Phone<input name="phone" maxlength="50"></label><label>Email<input name="email" type="email"></label><label>Message<textarea name="message" required minlength="3" maxlength="2000"></textarea></label>'+preview+'<button class="btn">'+tr('Send enquiry','መልዕክት ይላኩ')+'</button><span id="result" role="status"></span></form></section>';
 const html='<!doctype html><html lang="'+(c.language==='am'?'am':'en')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="'+e(c.seo_description||c.intro||'')+'"><title>'+e(c.seo_title||name)+'</title><style>'+
 ':root{--brand:'+color+';--accent:'+accent+';--ink:#18231f;--muted:#65716c;--paper:#f7f8f5}*{box-sizing:border-box}body{margin:0;color:var(--ink);font:16px/1.7 Inter,Arial,sans-serif}.wrap{max-width:1160px;margin:auto;padding:0 24px}.nav{display:flex;justify-content:space-between;align-items:center;gap:18px;min-height:78px;border-bottom:1px solid #e7ebe7}.brand{font-weight:850;font-size:21px;text-decoration:none}.nav nav{display:flex;gap:18px;flex-wrap:wrap}.nav nav a{text-decoration:none;color:var(--muted)}.btn{display:inline-block;background:var(--brand);color:white;padding:12px 19px;border-radius:7px;text-decoration:none;border:0;font-weight:700;cursor:pointer}.ghost{background:transparent;color:var(--brand);border:1px solid var(--brand)}.hero{display:grid;grid-template-columns:1fr 1fr;gap:42px;align-items:center;padding:72px 0}.hero h1{font-size:clamp(38px,5.5vw,68px);line-height:1.08;margin:12px 0}.hero p{color:var(--muted);font-size:18px}.hero-img{width:100%;max-height:440px;object-fit:cover;border-radius:12px}.section{padding:65px 0}.shaded{background:var(--paper);padding:65px max(24px,calc((100% - 1160px)/2))}.section h2{font-size:clamp(30px,4vw,44px);line-height:1.15}.cards,.team-grid,.gallery,.quotes{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.card,.person,blockquote{border:1px solid #e5eae5;border-radius:10px;padding:22px;background:white}.card p,.person p{color:var(--muted)}.person{padding:0;overflow:hidden}.person img{width:100%;height:220px;object-fit:cover}.person div{padding:18px}.gallery img{width:100%;height:230px;object-fit:cover;border-radius:8px}.about,.contact{display:grid;grid-template-columns:1fr 1fr;gap:40px}.form{max-width:720px}.form label,#enquiry label{display:block;margin:12px 0;font-weight:600}input,textarea{display:block;width:100%;padding:12px;border:1px solid #d9dfda;border-radius:6px;font:inherit;margin-top:5px}textarea{min-height:100px}.map iframe{width:100%;height:310px;border:0}.hours{list-style:none;padding:0}.hours li{display:flex;justify-content:space-between;padding:8px;border-bottom:1px solid #ddd}footer{padding:24px 0;color:var(--muted);border-top:1px solid #ddd}@media(max-width:760px){.wrap{padding:0 17px}.nav{padding:14px 0;flex-wrap:wrap}.nav nav{order:3;width:100%}.hero,.about,.contact{grid-template-columns:1fr;gap:22px;padding:42px 0}.cards,.team-grid,.gallery,.quotes{grid-template-columns:1fr}.shaded{padding:44px 17px}.section{padding:45px 0}}'+
 '</style></head><body><main class="wrap"><header class="nav"><a class="brand" href="#top">'+name+'</a><nav><a href="#services">Services</a>'+(team?'<a href="#team">Team</a>':'')+'<a href="#about">About</a><a href="#contact">Contact</a></nav><a class="btn" href="'+(isBooking?'#booking':'#contact')+'">'+(isBooking?'Book now':'Contact')+'</a></header><section id="top" class="hero"><div><small>'+e(c.eyebrow||template.toUpperCase())+'</small><h1>'+e(c.tagline||'Professional service you can trust.')+'</h1><p>'+e(c.intro||'')+'</p><a class="btn" href="'+(isBooking?'#booking':'#contact')+'">'+(isBooking?'Book an appointment':'Request a consultation')+'</a> '+whatsapp+'</div>'+hero+'</section>'+
 '<section id="services" class="section"><h2>'+e(c.services_heading||(template==='clinic'?'Treatments and dental services':'Our services'))+'</h2><div class="cards">'+(services||'<p>Contact us to learn more about our services.</p>')+'</div></section>'+
 '<section id="about" class="section about"><div><h2>'+e(c.about_heading||'About us')+'</h2><p>'+e(c.about||'')+'</p></div>'+(c.about_asset_id?'<img class="hero-img" src="'+media(c.about_asset_id)+'" alt="'+name+'">':'')+'</section>'+
 (team?'<section id="team" class="section shaded"><h2>'+e(c.team_heading||(template==='clinic'?'Meet our specialists':'Meet our team'))+'</h2><div class="team-grid">'+team+'</div></section>':'')+
 (gallery?'<section class="section"><h2>'+e(c.gallery_heading||'Gallery')+'</h2><div class="gallery">'+gallery+'</div></section>':'')+
 (testimonials?'<section class="section shaded"><h2>What customers say</h2><div class="quotes">'+testimonials+'</div></section>':'')+booking+enquiry+'</main><section class="map"><iframe title="Google Maps location" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="'+mapEmbed+'"></iframe></section><footer class="wrap">© '+new Date().getFullYear()+' '+name+'</footer><script>'+
 "async function send(f,url,id,msg){const s=document.getElementById(id);s.textContent='Sending…';try{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(f)))});const d=await r.json();if(!r.ok)throw new Error(d.message||'Unable to submit');s.textContent=d.message||msg;f.reset()}catch(x){s.textContent=x.message||'Please try again'}}document.getElementById('enquiry')?.addEventListener('submit',e=>{e.preventDefault();send(e.currentTarget,'/api/public/websites/"+encodeURIComponent(website.id)+"/enquiries','result','Enquiry received')});document.getElementById('booking-form')?.addEventListener('submit',e=>{e.preventDefault();send(e.currentTarget,'/api/public/websites/"+encodeURIComponent(website.id)+"/bookings','booking-result','Booking request received')});"+
 '</script></body></html>';
 return new Response(html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin','content-security-policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: https:; frame-src https://www.google.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"}});
}
export default {
  async fetch(request: Request, env: any, ctx: any): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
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
