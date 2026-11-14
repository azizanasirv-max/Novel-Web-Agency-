const WEBSITE_ID = "web-test-site";

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="A demonstration website built and hosted by NexusWeb.">
  <title>Northstar Home Services | Test Website</title>
  <link rel="stylesheet" href="/styles.css">
  <script src="/app.js" defer></script>
</head>
<body>
  <header class="site-header">
    <a class="brand" href="#"><span class="brand-mark">N</span> NORTHSTAR <small>HOME SERVICES</small></a>
    <nav><a href="#services">Services</a><a href="#about">About</a><a class="nav-cta" href="#contact">Get a quote</a></nav>
  </header>
  <main>
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow">LOCAL SERVICE. DONE RIGHT.</p>
        <h1>Make your home work better.</h1>
        <p class="lead">Reliable home care, thoughtful improvements, and straightforward service from a team that respects your time.</p>
        <a class="button" href="#contact">Request a free estimate <span>→</span></a>
        <p class="trust">Clear communication · Quality workmanship · No-pressure estimates</p>
      </div>
      <div class="hero-art" aria-label="Abstract illustration of a modern home">
        <div class="sun"></div><div class="house"><div class="roof"></div><div class="house-body"><div class="window"></div><div class="door"></div></div></div>
        <div class="plant plant-one"></div><div class="plant plant-two"></div>
      </div>
    </section>
    <section class="intro section" id="about"><p class="eyebrow">A BETTER SERVICE EXPERIENCE</p><h2>Good work starts with listening.</h2><p>Every home is different. We take time to understand what you need, explain the options, and deliver practical solutions with care.</p></section>
    <section class="section services" id="services"><div class="section-heading"><div><p class="eyebrow">WHAT WE DO</p><h2>Services built around you.</h2></div><p>Dependable help for the projects that matter.</p></div>
      <div class="service-grid">
        <article><span class="number">01</span><h3>Home maintenance</h3><p>Seasonal upkeep and everyday repairs to keep your space in good shape.</p></article>
        <article><span class="number">02</span><h3>Home improvements</h3><p>Thoughtful upgrades that make your home more comfortable and functional.</p></article>
        <article><span class="number">03</span><h3>Project support</h3><p>Practical guidance and reliable coordination from first call to final details.</p></article>
      </div>
    </section>
    <section class="callout"><p class="eyebrow">THE NORTHSTAR APPROACH</p><h2>Professional service.<br>Personal attention.</h2><p>We believe great service should feel simple: show up, do the work carefully, and keep you informed.</p></section>
    <section class="section contact" id="contact"><div class="contact-copy"><p class="eyebrow">LET'S TALK ABOUT YOUR PROJECT</p><h2>Tell us what you need.</h2><p>Send a few details and our team will follow up. This demo form stores submissions in the shared NexusWeb database, tagged to this website.</p><div class="contact-note"><strong>Built for real enquiries.</strong><span>Responsive layout · Server-side validation · Website-scoped records</span></div></div>
      <form id="enquiry-form">
        <label>Your name<input name="name" autocomplete="name" required maxlength="100" placeholder="Jane Smith"></label>
        <label>Email address<input name="email" type="email" autocomplete="email" required maxlength="180" placeholder="jane@example.com"></label>
        <label>Phone number<input name="phone" autocomplete="tel" maxlength="40" placeholder="(555) 123-4567"></label>
        <label>How can we help?<textarea name="message" required minlength="8" maxlength="2000" placeholder="Tell us a little about your project..."></textarea></label>
        <div class="trap" aria-hidden="true"><label>Leave this field empty<input name="company_website" tabindex="-1" autocomplete="off"></label></div>
        <button class="button submit" type="submit">Send my enquiry <span>→</span></button>
        <p class="form-status" id="form-status" role="status" aria-live="polite"></p>
      </form>
    </section>
  </main>
  <footer><a class="brand" href="#"><span class="brand-mark">N</span> NORTHSTAR</a><span>Demo website · Powered by NexusWeb</span><span>© <span id="year"></span> Northstar Home Services</span></footer>
</body>
</html>`;

const CSS = `:root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#172c29;background:#fbfaf7;font-synthesis:none;text-rendering:optimizeLegibility;--green:#174b42;--lime:#c6d98b;--muted:#66736d;--line:#e4e8df}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0}a{color:inherit;text-decoration:none}.site-header{height:82px;max-width:1180px;margin:auto;padding:0 28px;display:flex;align-items:center;justify-content:space-between}.brand{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:850;letter-spacing:.12em}.brand small{font-size:9px;letter-spacing:.14em;color:#77847c;margin-left:-5px;margin-top:19px}.brand-mark{display:grid;place-items:center;width:34px;height:34px;border-radius:11px;background:var(--green);color:white;font-size:18px;letter-spacing:0}.site-header nav{display:flex;align-items:center;gap:34px;font-size:13px;font-weight:650}.nav-cta{background:var(--green);color:white;padding:12px 18px;border-radius:5px}.hero{max-width:1180px;margin:28px auto 0;padding:60px 28px 92px;display:grid;grid-template-columns:1.02fr .98fr;align-items:center;gap:42px}.eyebrow{font-size:10px;font-weight:800;letter-spacing:.19em;color:#74836d}.hero h1{font-family:Georgia,serif;font-weight:500;font-size:clamp(48px,6vw,76px);line-height:1.02;letter-spacing:-.045em;max-width:600px;margin:20px 0}.lead{font-size:17px;line-height:1.8;color:var(--muted);max-width:510px}.button{display:inline-flex;align-items:center;justify-content:space-between;gap:28px;padding:16px 20px;border:0;border-radius:5px;background:var(--green);color:white;font-size:13px;font-weight:750;cursor:pointer}.hero .button{margin-top:20px}.button span{font-size:19px}.trust{font-size:10px;color:#7b857d;margin-top:24px}.hero-art{height:410px;position:relative;overflow:hidden;background:#e9eee4;border-radius:48% 48% 8px 8px}.sun{position:absolute;width:150px;height:150px;border-radius:50%;background:#d2dfae;top:48px;right:80px}.house{position:absolute;width:310px;height:230px;left:50%;bottom:48px;transform:translateX(-50%)}.roof{position:absolute;left:0;top:0;width:0;height:0;border-left:155px solid transparent;border-right:155px solid transparent;border-bottom:120px solid #315f50}.house-body{position:absolute;top:112px;left:35px;width:240px;height:118px;background:#f8f6ed;border:5px solid #315f50}.window{position:absolute;left:30px;top:25px;width:58px;height:58px;background:#c2d4c4;border:5px solid #315f50}.door{position:absolute;right:30px;bottom:0;width:48px;height:88px;background:#d4b88e;border:5px solid #315f50;border-bottom:0}.plant{position:absolute;bottom:45px;width:65px;height:90px;border-bottom:12px solid #6d8569}.plant:before,.plant:after{content:"";position:absolute;width:24px;height:48px;background:#819a78;border-radius:100% 0 100% 0;bottom:20px}.plant:before{left:5px;transform:rotate(-25deg)}.plant:after{right:4px;transform:rotate(35deg)}.plant-one{left:55px}.plant-two{right:40px;transform:scale(.8)}.section{max-width:1124px;margin:auto;padding:80px 28px}.intro{border-top:1px solid var(--line);max-width:1068px}.intro h2,.section h2,.callout h2{font-family:Georgia,serif;font-size:clamp(34px,4vw,49px);font-weight:500;letter-spacing:-.035em;margin:13px 0}.intro>p:last-child{max-width:620px;color:var(--muted);line-height:1.8}.section-heading{display:flex;justify-content:space-between;align-items:end;margin-bottom:30px}.section-heading>p{color:var(--muted);font-size:13px}.service-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.service-grid article{padding:28px;border:1px solid var(--line);background:white;min-height:210px}.number{font-size:11px;color:#899b77;font-weight:800}.service-grid h3{font-family:Georgia,serif;font-size:23px;font-weight:500;margin:28px 0 8px}.service-grid p{font-size:13px;color:var(--muted);line-height:1.8}.callout{margin:0 auto;max-width:1124px;padding:65px 8%;background:#e9eee4;text-align:center}.callout h2{font-size:clamp(38px,5vw,58px)}.callout>p:last-child{max-width:510px;margin:15px auto 0;color:var(--muted);line-height:1.8}.contact{display:grid;grid-template-columns:.9fr 1.1fr;gap:90px;padding-top:100px;padding-bottom:100px}.contact-copy h2{font-size:clamp(40px,5vw,58px)}.contact-copy>p:not(.eyebrow){color:var(--muted);line-height:1.8;font-size:14px}.contact-note{margin-top:40px;padding-top:18px;border-top:1px solid var(--line);display:grid;gap:7px;font-size:12px}.contact-note span{color:var(--muted)}form{padding:30px;background:white;border:1px solid var(--line)}label{display:block;font-size:11px;font-weight:750;margin-bottom:17px}input,textarea{display:block;width:100%;margin-top:8px;padding:13px 12px;border:1px solid #dce2d9;border-radius:3px;background:#fff;font:13px inherit;color:#172c29}textarea{min-height:120px;resize:vertical}.submit{width:100%}.form-status{min-height:20px;font-size:12px;color:var(--green)}.trap{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}footer{max-width:1124px;margin:auto;padding:25px 28px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;color:#7b857d;font-size:10px}footer .brand{color:#172c29}@media(max-width:760px){.site-header{height:72px;padding:0 18px}.site-header nav{gap:14px;font-size:11px}.site-header nav a:not(.nav-cta){display:none}.hero{grid-template-columns:1fr;padding:40px 20px 60px;gap:34px}.hero-art{height:310px}.house{transform:translateX(-50%) scale(.8);transform-origin:bottom center}.section{padding:62px 20px}.section-heading{display:block}.service-grid{grid-template-columns:1fr}.contact{grid-template-columns:1fr;gap:30px}.callout{margin:0 18px;padding:50px 20px}footer{padding:22px 18px;gap:15px;flex-wrap:wrap}footer>span:last-child{width:100%}}`;

const JS = `document.getElementById("year").textContent = new Date().getFullYear();
const form = document.getElementById("enquiry-form");
const status = document.getElementById("form-status");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "Sending your enquiry…";
  try {
    const response = await fetch("/api/enquiries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "We could not send your enquiry.");
    form.reset();
    status.textContent = "Thank you. Your enquiry has been received.";
  } catch (error) {
    status.textContent = error.message || "Please try again in a moment.";
  } finally {
    button.disabled = false;
  }
});`;

async function handleApi(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/health" && request.method === "GET") {
    try {
      await env.DB.prepare("SELECT 1").first();
      return Response.json({ status: "ok", database: "healthy", website_id: WEBSITE_ID });
    } catch {
      return Response.json({ status: "error", database: "unavailable" }, { status: 503 });
    }
  }
  if (url.pathname !== "/api/enquiries" || request.method !== "POST") {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (typeof body.company_website === "string" && body.company_website.trim()) {
    return Response.json({ success: true });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (name.length < 2 || name.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 180 || phone.length > 40 || message.length < 8 || message.length > 2000) {
    return Response.json({ error: "Enter a valid name, email address, and message of at least 8 characters." }, { status: 400 });
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.DB.prepare("INSERT INTO website_enquiries (id, website_id, name, email, phone, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, WEBSITE_ID, name, email, phone || null, message, now).run();
    return Response.json({ success: true, enquiry_id: id }, { status: 201 });
  } catch (error) {
    console.error("[TEST_SITE_ENQUIRY]", error);
    return Response.json({ error: "Your enquiry could not be saved. Please try again." }, { status: 500 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env);
    if (url.pathname === "/styles.css") return new Response(CSS, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=3600" } });
    if (url.pathname === "/app.js") return new Response(JS, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" } });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    return new Response(PAGE, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=60",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
        "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
      }
    });
  }
};
