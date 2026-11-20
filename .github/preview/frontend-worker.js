export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    };
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "This is a frontend-only preview. Live API actions are disabled." }, { status: 503, headers });
    }
    const response = await env.ASSETS.fetch(request);
    const out = new Headers(response.headers);
    for (const [key, value] of Object.entries(headers)) out.set(key, value);
    out.set("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers: out });
  }
};
