const PROXY_PREFIX = "/supabase-proxy";
const ALLOWED_ORIGIN = "https://kuro2.cc.cd";
const ALLOWED_METHODS = "GET,POST,PUT,PATCH,DELETE,OPTIONS";
const ALLOWED_HEADERS = [
  "authorization", "apikey", "content-type", "accept", "prefer", "range",
  "x-client-info", "x-supabase-api-version", "accept-profile", "content-profile",
  "cache-control", "x-upsert", "x-file-size", "x-metadata"
].join(", ");

function normalizeOrigin(value) {
  if (!value) return "";
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.origin : "";
  } catch { return ""; }
}

function corsHeaders(origin) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": ALLOWED_METHODS,
    "access-control-allow-headers": ALLOWED_HEADERS,
    "access-control-max-age": "600",
    "vary": "Origin"
  };
}

function jsonError(message, status, origin = "") {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (origin === ALLOWED_ORIGIN) Object.assign(headers, corsHeaders(origin));
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

function routeType(path, method) {
  if (/^\/auth\/v1\/[A-Za-z0-9/_-]+$/.test(path) &&
      ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return "auth";
  if (path === "/rest/v1/profiles" && ["GET", "POST", "PATCH"].includes(method)) return "profiles";
  // The shared follows table is read-only through this public gateway; RLS still enforces the user JWT.\n  if (path === "/rest/v1/follows" && method === "GET") return "follows-read";\n  if (path === "/functions/v1/username-auth" && method === "POST") return "username-auth";

  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  const avatarUpload = new RegExp("^/storage/v1/object/avatars/" + uuid +
    "/avatar-" + uuid + "\\.(?:jpg|jpeg|png|webp)$", "i");
  const avatarRead = new RegExp("^/storage/v1/object/public/avatars/" + uuid +
    "/[A-Za-z0-9_-]{1,120}\\.(?:jpg|jpeg|png|webp)$", "i");
  if (avatarUpload.test(path) && method === "POST") return "avatar-upload";
  if (avatarRead.test(path) && method === "GET") return "avatar-read";
  return "";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== PROXY_PREFIX && !url.pathname.startsWith(PROXY_PREFIX + "/")) {
      return new Response("Not found", { status: 404 });
    }

    const origin = normalizeOrigin(request.headers.get("origin"));
    const hasOrigin = Boolean(request.headers.get("origin"));
    const path = url.pathname.slice(PROXY_PREFIX.length) || "/";
    const method = request.method.toUpperCase();
    const route = routeType(path, method === "OPTIONS"
      ? String(request.headers.get("access-control-request-method") || "").toUpperCase()
      : method);
    if (!route) return jsonError("Supabase proxy route is not allowed", 404, origin);

    const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
    const referrerOrigin = normalizeOrigin(request.headers.get("referer"));
    const sameOriginRead = !hasOrigin && ["GET", "HEAD"].includes(method) &&
      (fetchSite === "same-origin" || referrerOrigin === ALLOWED_ORIGIN);
    const publicAvatarRead = route === "avatar-read" && !hasOrigin;
    if ((hasOrigin && origin !== ALLOWED_ORIGIN) || (!hasOrigin && !sameOriginRead && !publicAvatarRead)) {
      return jsonError("Origin not allowed", 403);
    }
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      return jsonError("Supabase gateway is not configured", 503, origin);
    }

    const headers = new Headers();
    for (const name of [
      "accept", "content-type", "prefer", "range", "x-client-info",
      "x-supabase-api-version", "accept-profile", "content-profile",
      "cache-control", "x-upsert", "x-file-size", "x-metadata"
    ]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (origin) headers.set("origin", origin);

    const authorization = request.headers.get("authorization");
    if (authorization && !/^Bearer\s+kuro-sns-cloudflare-proxy$/i.test(authorization)) {
      headers.set("authorization", authorization);
    }
    // Use only the publishable/anon key. Never bind a service_role key to this public gateway.
    headers.set("apikey", env.SUPABASE_ANON_KEY);

    let body;
    if (!["GET", "HEAD"].includes(method)) {
      const limit = route === "avatar-upload" ? 5 * 1024 * 1024 : 1024 * 1024;
      const declaredSize = Number(request.headers.get("content-length") || 0);
      if (declaredSize > limit) return jsonError("Request body is too large", 413, origin);
      body = await request.arrayBuffer();
      if (body.byteLength > limit) return jsonError("Request body is too large", 413, origin);
    }

    const target = env.SUPABASE_URL.replace(/\/$/, "") + path + url.search;
    let upstream;
    try {
      upstream = await fetch(target, { method, headers, body, redirect: "manual" });
    } catch {
      return jsonError("Supabase upstream is unavailable", 502, origin);
    }

    const responseHeaders = new Headers();
    for (const name of [
      "content-type", "content-range", "content-length", "etag", "last-modified",
      "accept-ranges", "content-disposition", "preference-applied", "content-location",
      "location", "retry-after", "x-total-count"
    ]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("cache-control", route === "avatar-read"
      ? (upstream.headers.get("cache-control") || "public, max-age=300")
      : "no-store");
    if (origin) {
      for (const [name, value] of Object.entries(corsHeaders(origin))) responseHeaders.set(name, value);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders
    });
  }
};
