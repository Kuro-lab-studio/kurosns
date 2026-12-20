import test from "node:test";
import assert from "node:assert/strict";
import worker from "./kuro-sns-worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROFILE = {
  id: USER_ID,
  username: "body_limit_test",
  display_name: "Body limit test",
  bio: "",
  avatar_url: "",
  website: "",
  social_links: {},
  kuro_id: ""
};
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "content-type": "application/json" }
});

function mockSupabase(t) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = String(init.method || "GET").toUpperCase();
    calls.push({ url, method, body: init.body });
    if (url.pathname === "/auth/v1/user") {
      return json({ id: USER_ID, email: "body-limit@example.invalid" });
    }
    if (url.pathname === "/rest/v1/profiles") {
      if (method === "PATCH") return json([{ ...PROFILE, bio: "updated" }]);
      return json([PROFILE]);
    }
    throw new Error("Unexpected mocked fetch: " + url.href);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return calls;
}

function profileRequest(body) {
  return new Request("https://api.kurosns.cc.cd/api/me", {
    method: "PATCH",
    headers: {
      origin: "https://kurosns.cc.cd",
      authorization: "Bearer test-access-token",
      "content-type": "application/json"
    },
    body
  });
}

function streamedProfileRequest(body, chunkSize = 16 * 1024) {
  const bytes = new TextEncoder().encode(body);
  let offset = 0;
  let canceled = false;
  const stream = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, bytes.byteLength);
      controller.enqueue(bytes.slice(offset, end));
      offset = end;
    },
    cancel() {
      canceled = true;
    }
  });
  return {
    // Keep the original stream observable: Request may tee/wrap its body stream in Node.
    request: {
      url: "https://api.kurosns.cc.cd/api/me",
      method: "PATCH",
      headers: new Headers({
        origin: "https://kurosns.cc.cd",
        authorization: "Bearer test-access-token",
        "content-type": "application/json"
      }),
      body: stream
    },
    wasCanceled: () => canceled
  };
}

test("oversized JSON is rejected while streaming before profile writes", async t => {
  const calls = mockSupabase(t);
  const oversized = JSON.stringify({ bio: "x".repeat(MAX_JSON_BODY_BYTES + 1) });
  const response = await worker.fetch(profileRequest(oversized), {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key"
  });

  assert.equal(response.status, 413);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://kurosns.cc.cd");
  assert.equal(calls.some(call => call.url.pathname === "/rest/v1/profiles" && call.method === "PATCH"), false);
});

test("chunked JSON without Content-Length is stopped above 1 MiB", async t => {
  const calls = mockSupabase(t);
  // Multibyte text ensures the limit is measured in UTF-8 bytes, not characters.
  const oversized = JSON.stringify({ bio: "あ".repeat(350_000) });
  const streamed = streamedProfileRequest(oversized);
  assert.equal(streamed.request.headers.get("content-length"), null);

  const response = await worker.fetch(streamed.request, {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key"
  });

  assert.equal(response.status, 413);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://kurosns.cc.cd");
  assert.equal(streamed.wasCanceled(), true);
  assert.equal(calls.some(call => call.url.pathname === "/rest/v1/profiles" && call.method === "PATCH"), false);
});

test("streamed JSON at exactly 1 MiB remains accepted", async t => {
  const calls = mockSupabase(t);
  const exactLimit = `{"bio":"${"x".repeat(MAX_JSON_BODY_BYTES - 10)}"}`;
  assert.equal(new TextEncoder().encode(exactLimit).byteLength, MAX_JSON_BODY_BYTES);
  const streamed = streamedProfileRequest(exactLimit);

  const response = await worker.fetch(streamed.request, {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key"
  });

  assert.equal(response.status, 200);
  assert.equal(calls.some(call => call.url.pathname === "/rest/v1/profiles" && call.method === "PATCH"), true);
});

test("normal JSON profile updates still reach Supabase", async t => {
  const calls = mockSupabase(t);
  const response = await worker.fetch(profileRequest(JSON.stringify({ bio: "通常サイズの更新" })), {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key"
  });

  assert.equal(response.status, 200);
  assert.equal(calls.some(call => call.url.pathname === "/rest/v1/profiles" && call.method === "PATCH"), true);
});
