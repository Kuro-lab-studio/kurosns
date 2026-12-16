import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "./worker.js";

const env = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "test-publishable-key" };
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "content-type": "application/json" }
});

test("kuro2 Auth uses the Cloudflare proxy and injects the publishable key", async t => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init = {}) => {
    captured = { url: new URL(typeof input === "string" ? input : input.url), headers: new Headers(init.headers) };
    return json({ id: "test-user" });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/auth/v1/user", {
    headers: { origin: "https://kuro2.cc.cd", authorization: "Bearer kuro-sns-cloudflare-proxy", apikey: "browser-placeholder" }
  }), env);

  assert.equal(response.status, 200);
  assert.equal(captured.url.origin, env.SUPABASE_URL);
  assert.equal(captured.url.pathname, "/auth/v1/user");
  assert.equal(captured.headers.get("apikey"), env.SUPABASE_ANON_KEY);
  assert.equal(captured.headers.get("authorization"), null);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://kuro2.cc.cd");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("follows read queries are allowed and preserve the authenticated user JWT", async t => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init = {}) => {
    captured = { url: new URL(typeof input === "string" ? input : input.url), headers: new Headers(init.headers) };
    return json([{ following_id: "user-2" }]);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const query = "?select=following_id&follower_id=eq.11111111-1111-4111-8111-111111111111";
  const response = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/rest/v1/follows" + query, {
    headers: { origin: "https://kuro2.cc.cd", authorization: "Bearer user-jwt" }
  }), env);

  assert.equal(response.status, 200);
  assert.equal(captured.url.pathname, "/rest/v1/follows");
  assert.equal(captured.url.search, query);
  assert.equal(captured.headers.get("authorization"), "Bearer user-jwt");
  assert.equal(captured.headers.get("apikey"), env.SUPABASE_ANON_KEY);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("follows mutations remain blocked by the public gateway", async () => {
  const response = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/rest/v1/follows", {
    method: "POST",
    headers: { origin: "https://kuro2.cc.cd", "content-type": "application/json" },
    body: JSON.stringify({ follower_id: "x", following_id: "y" })
  }), env);
  assert.equal(response.status, 404);

  const preflight = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/rest/v1/follows", {
    method: "OPTIONS",
    headers: { origin: "https://kuro2.cc.cd", "access-control-request-method": "POST" }
  }), env);
  assert.equal(preflight.status, 404);
});

test("profile reads preserve the user JWT and query string", async t => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init = {}) => {
    captured = { url: new URL(typeof input === "string" ? input : input.url), headers: new Headers(init.headers) };
    return json([]);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/rest/v1/profiles?select=id,username", {
    headers: { origin: "https://kuro2.cc.cd", authorization: "Bearer user-jwt" }
  }), env);

  assert.equal(response.status, 200);
  assert.equal(captured.url.pathname, "/rest/v1/profiles");
  assert.equal(captured.url.search, "?select=id,username");
  assert.equal(captured.headers.get("authorization"), "Bearer user-jwt");
  assert.equal(captured.headers.get("apikey"), env.SUPABASE_ANON_KEY);
});

test("username auth Edge Function receives the approved origin", async t => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init = {}) => {
    captured = { url: new URL(typeof input === "string" ? input : input.url), headers: new Headers(init.headers) };
    return json({ ok: true });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/functions/v1/username-auth", {
    method: "POST", headers: { origin: "https://kuro2.cc.cd", "content-type": "application/json" },
    body: JSON.stringify({ action: "login" })
  }), env);

  assert.equal(response.status, 200);
  assert.equal(captured.url.pathname, "/functions/v1/username-auth");
  assert.equal(captured.headers.get("origin"), "https://kuro2.cc.cd");
});

test("unapproved origins and routes are rejected", async () => {
  const badOrigin = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/auth/v1/user", {
    headers: { origin: "https://attacker.example" }
  }), env);
  assert.equal(badOrigin.status, 403);

});

test("preflight allows supabase-js headers only for kuro2", async () => {
  const response = await worker.fetch(new Request("https://kuro2.cc.cd/supabase-proxy/rest/v1/profiles", {
    method: "OPTIONS",
    headers: {
      origin: "https://kuro2.cc.cd",
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization,apikey,accept-profile,prefer"
    }
  }), env);

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://kuro2.cc.cd");
  assert.match(response.headers.get("access-control-allow-headers"), /authorization/i);
  assert.match(response.headers.get("access-control-allow-headers"), /apikey/i);
});

test("public avatar GET works without an Origin header", async t => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async input => {
    captured = new URL(typeof input === "string" ? input : input.url);
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const user = "11111111-1111-4111-8111-111111111111";
  const file = "avatar-22222222-2222-4222-8222-222222222222.png";
  const response = await worker.fetch(new Request(
    "https://kuro2.cc.cd/supabase-proxy/storage/v1/object/public/avatars/" + user + "/" + file
  ), env);

  assert.equal(response.status, 200);
  assert.equal(captured.pathname, "/storage/v1/object/public/avatars/" + user + "/" + file);
});

const featureNames = ["home", "posts", "community", "settings", "chat", "notifications", "profile", "calls"];
  function readFrontendSource(path) {
    const html = fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
    const assetRoot = path.startsWith("mobile/") ? "../mobile/assets/js" : "../assets/js";
    const modules = featureNames.map(name => fs.readFileSync(new URL(assetRoot + "/features/" + name + ".js", import.meta.url), "utf8"));
    const core = fs.readFileSync(new URL(assetRoot + "/core.js", import.meta.url), "utf8");
    return [html, ...modules, core].join("\n");
  }

test("PC, legacy and mobile frontends use the domain-appropriate KURO SNS Supabase proxy", () => {
  const configSource = fs.readFileSync(new URL("../kuro-sns-config.js", import.meta.url), "utf8");
  for (const host of ["kurosns.cc.cd", "kuro2.cc.cd"]) {
    const origin = "https://" + host;
    const sandbox = { window: { location: { hostname: host, origin } } };
    vm.runInNewContext(configSource, sandbox);
    const config = sandbox.window.KURO_SNS_CONFIG;
    assert.equal(
      config.supabaseProxyBase,
      host === "kuro2.cc.cd"
        ? origin + "/api/supabase-proxy"
        : "https://api.kurosns.cc.cd/api/supabase-proxy",
      host + " must use its correct Supabase proxy"
    );
    assert.equal(config.apiBase, host === "kuro2.cc.cd" ? origin + "/api" : "https://api.kurosns.cc.cd/api");
    assert.equal(config.supabaseUrl, host === "kuro2.cc.cd" ? origin : "https://api.kurosns.cc.cd");
  }

  for (const path of ["index.html", "kuro-sns.html", "mobile/index.html"]) {
    const html = readFrontendSource(path);
    const match = html.match(/const supabaseProxyFetch=async\(input,init\)=>\{[\s\S]*?\n\};/);
    assert.ok(match, path + " must define the Supabase proxy fetch adapter");
    assert.ok(
      'const SUPABASE_PROXY_BASE = "https://kuro2.cc.cd/api/supabase-proxy";',
      path + " must read the proxy URL from the domain-aware config"
    );
    const checkable = [
      'const KURO_CONFIG = { supabaseProxyBase: "https://kuro2.cc.cd/api/supabase-proxy" };',
      'const API_BASE = "https://kuro2.cc.cd/api";',
      'const SUPABASE_PROXY_BASE = "https://kuro2.cc.cd/api/supabase-proxy";',
      match[0]
    ].join("\n");
    assert.doesNotThrow(() => new vm.Script(checkable), path + " Supabase fetch adapter must be valid JavaScript");
    assert.ok(html.includes("return SUPABASE_PROXY_BASE+storagePath+imageUrl.search;"), path + " avatars must use the selected proxy");
    assert.ok(html.includes("fetch(SUPABASE_PROXY_BASE+'/functions/v1/username-auth'"), path + " username auth must use the selected proxy");
    assert.ok(html.includes("fetch(SUPABASE_PROXY_BASE+'/auth/v1/logout'"), path + " logout must use the selected proxy");
    assert.ok(!html.includes("api.kurosns.cc.cd/api/supabase-proxy';"), path + " must not hardcode the primary proxy host");
    assert.ok(html.includes("legacyProxyPrefix='/kurosns-api/api/supabase-proxy'"), path + " must recognize the exact previous KUROLAB avatar proxy prefix");
    assert.ok(html.includes("imageUrl.hostname==='kurolab.cc.cd'"), path + " must only rewrite avatars from the known legacy host");
  }
});;

test("Supabase username-auth explicitly allows the second KURO SNS public domain", () => {
  const source = fs.readFileSync(new URL("../supabase/functions/username-auth/index.ts", import.meta.url), "utf8");
  assert.ok(source.includes('origin !== "https://kuro2.cc.cd"'), "kuro2 must pass the clientApp-specific origin gate");
  assert.ok(source.includes('if (origin && !ALLOWED_ORIGINS.has(origin))'), "the general Edge Function allowlist must remain active");
});

test("same-origin Auth and profile GETs without Origin use Fetch Metadata", async t => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: new URL(typeof input === "string" ? input : input.url), headers: new Headers(init.headers) });
    return json([]);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(new Request(
    "https://kuro2.cc.cd/supabase-proxy/rest/v1/profiles?select=id,username",
    { headers: { "sec-fetch-site": "same-origin", authorization: "Bearer user-jwt" } }
  ), env);

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.pathname, "/rest/v1/profiles");
  assert.equal(calls[0].headers.get("authorization"), "Bearer user-jwt");

  const crossSite = await worker.fetch(new Request(
    "https://kuro2.cc.cd/supabase-proxy/rest/v1/profiles?select=id,username",
    { headers: { "sec-fetch-site": "cross-site" } }
  ), env);

  assert.equal(crossSite.status, 403);
  assert.equal(calls.length, 1);
});

test("same-origin GETs can fall back to a same-origin Referer when Fetch Metadata is absent", async t => {
  const originalFetch = globalThis.fetch;
  let callCount = 0;
  globalThis.fetch = async () => {
    callCount += 1;
    return json({ id: "test-user" });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const allowed = await worker.fetch(new Request(
    "https://kuro2.cc.cd/supabase-proxy/auth/v1/user",
    { headers: { referer: "https://kuro2.cc.cd/profile" } }
  ), env);
  assert.equal(allowed.status, 200);

  const blocked = await worker.fetch(new Request(
    "https://kuro2.cc.cd/supabase-proxy/auth/v1/user",
    { headers: { referer: "https://attacker.example/page" } }
  ), env);
  assert.equal(blocked.status, 403);
  assert.equal(callCount, 1);
});
