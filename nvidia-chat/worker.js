const NVIDIA_BASE = "https://integrate.api.nvidia.com/v1";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return json({ ok: true, worker: "floral-boat-f781", keyConfigured: Boolean(env.NVIDIA_API_KEY) });
    }
    if (url.pathname === "/api/models" && request.method === "GET") {
      if (!env.NVIDIA_API_KEY) return json({ error: "NVIDIA_API_KEY secret is missing on this Worker." }, 503);
      try {
        const upstream = await fetch(NVIDIA_BASE + "/models", {
          headers: { Authorization: "Bearer " + env.NVIDIA_API_KEY, Accept: "application/json" }
        });
        const raw = await upstream.text();
        let body;
        try { body = JSON.parse(raw); } catch { body = { upstream_body: raw.slice(0, 1200) }; }
        if (!upstream.ok) return json({ error: "NVIDIA model catalogue request failed", upstream_status: upstream.status, details: body }, upstream.status);
        const candidates = Array.isArray(body) ? body : (body.data || body.models || body.results || []);
        const models = candidates.map(item => typeof item === "string" ? { id: item } : item)
          .filter(item => item && (item.id || item.name))
          .map(item => ({ id: item.id || item.name, object: item.object || "model", owned_by: item.owned_by || item.publisher || null }));
        return json({ data: models, total: models.length, source: "NVIDIA NIM" });
      } catch (error) {
        return json({ error: "Could not reach NVIDIA", details: String(error) }, 502);
      }
    }
    if (url.pathname === "/api/chat" && request.method === "POST") {
      if (!env.NVIDIA_API_KEY) return json({ error: "NVIDIA_API_KEY secret is missing on this Worker." }, 503);
      let payload;
      try { payload = await request.json(); } catch { return json({ error: "Request body must be valid JSON." }, 400); }
      if (!payload || typeof payload.model !== "string" || !Array.isArray(payload.messages)) {
        return json({ error: "Request must include a model and messages array." }, 400);
      }
      try {
        const upstream = await fetch(NVIDIA_BASE + "/chat/completions", {
          method: "POST",
          headers: { Authorization: "Bearer " + env.NVIDIA_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(payload)
        });
        const raw = await upstream.text();
        let body;
        try { body = JSON.parse(raw); } catch { body = { message: raw.slice(0, 2000) }; }
        return json(body, upstream.status);
      } catch (error) {
        return json({ error: "Could not reach NVIDIA chat API", details: String(error) }, 502);
      }
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    return env.ASSETS.fetch(request);
  }
};
