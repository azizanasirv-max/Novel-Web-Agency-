export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const expected = env.PREVIEW_TOKEN;
    const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
    if (!expected) return new Response("Preview unavailable", { status: 503, headers });
    if (url.searchParams.get("preview_key") === expected) {
      const responseHeaders = new Headers({ ...headers, Location: url.origin + url.pathname + url.hash });
      responseHeaders.append("Set-Cookie", "nwa_frontend_preview=" + expected + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=432000");
      return new Response(null, { status: 302, headers: responseHeaders });
    }
    const cookie = request.headers.get("Cookie") || "";
    if (!cookie.split(";").some(value => value.trim() === "nwa_frontend_preview=" + expected)) {
      return new Response("Preview not found", { status: 404, headers });
    }
    if (url.pathname.startsWith("/api/")) return Response.json({ error: "This is a frontend-only preview. Live API actions are disabled." }, { status: 503, headers });
    const response = await env.ASSETS.fetch(request);
    const out = new Headers(response.headers);
    out.set("Cache-Control", "no-store");
    out.set("X-Robots-Tag", "noindex, nofollow");
    out.set("X-Content-Type-Options", "nosniff");
    out.set("Referrer-Policy", "no-referrer");
    out.set("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers: out });
  }
};
