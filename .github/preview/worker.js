export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const expected = env.PREVIEW_TOKEN;
    const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
    if (!expected) return new Response("Preview unavailable", { status: 503, headers: noStore });
    if (url.searchParams.get("preview_key") === expected) {
      const headers = new Headers({ ...noStore, Location: url.origin + url.pathname + url.hash });
      headers.append("Set-Cookie", "nwa_preview=" + expected + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=432000");
      return new Response(null, { status: 302, headers });
    }
    const cookie = request.headers.get("Cookie") || "";
    if (!cookie.split(";").some(value => value.trim() === "nwa_preview=" + expected)) {
      return new Response("Preview not found", { status: 404, headers: noStore });
    }
    if (url.pathname.startsWith("/api/")) {
      if (request.method !== "GET") {
        return Response.json({ error: "Preview mode: write actions are disabled." }, { status: 403, headers: noStore });
      }
      const routes = { "/api/services": "/services", "/api/availability": "/availability" };
      const suffix = routes[url.pathname];
      if (!suffix) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
      const target = new URL("/api/public/websites/" + encodeURIComponent(env.NEXUS_WEBSITE_ID) + suffix + url.search, env.NEXUS_API_URL);
      return fetch(new Request(target.toString(), { method: "GET", headers: { Accept: "application/json" } }));
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers });
  }
};
