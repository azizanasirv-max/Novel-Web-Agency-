export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const expected = env.PREVIEW_TOKEN;
    const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
    if (!expected) return new Response("Preview unavailable", { status: 503, headers: noStore });
    if (url.searchParams.get("preview_key") === expected) {
      const headers = new Headers({ ...noStore, Location: url.origin + url.pathname + url.hash });
      headers.append("Set-Cookie", "smile_preview=" + expected + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=432000");
      return new Response(null, { status: 302, headers });
    }
    const cookie = request.headers.get("Cookie") || "";
    if (!cookie.split(";").some(value => value.trim() === "smile_preview=" + expected)) {
      return new Response("Preview not found", { status: 404, headers: noStore });
    }
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "This test preview is read-only." }, { status: 403, headers: noStore });
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers });
  }
};