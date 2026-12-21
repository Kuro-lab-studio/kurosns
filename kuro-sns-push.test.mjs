import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import worker from "./kuro-sns-worker.js";

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROFILE = {
  id: USER_ID, username: "push_test_user", display_name: "Pushテスト",
  bio: "", avatar_url: "", website: "", social_links: {}, kuro_id: ""
};
const b64url = bytes => Buffer.from(bytes).toString("base64url");
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "content-type": "application/json" }
});

async function makeVapid() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]
  );
  const publicKey = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateJwk.d, VAPID_SUBJECT: "mailto:test@kurosns.cc.cd" };
}

async function makeSubscription() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]
  );
  const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const auth = b64url(crypto.getRandomValues(new Uint8Array(16)));
  return {
    endpoint: "https://fcm.googleapis.com/fcm/send/test-endpoint",
    expirationTime: null,
    keys: { p256dh, auth }
  };
}

class FakeD1 {
  constructor({ pushRows = [], count = 0 } = {}) {
    this.pushRows = pushRows;
    this.count = count;
    this.calls = [];
  }
  prepare(sql) {
    const owner = this;
    return { bind(...args) {
      return {
        run: async () => { owner.calls.push({ sql, args }); return { meta: { changes: 1 } }; },
        first: async () => {
          owner.calls.push({ sql, args });
          if (sql.includes("COUNT(*) AS count")) return { count: owner.count };
          if (sql.includes("SELECT id FROM push_subscriptions WHERE endpoint")) return null;
          return null;
        },
        all: async () => {
          owner.calls.push({ sql, args });
          if (sql.includes("FROM push_subscriptions")) return { results: owner.pushRows };
          return { results: [] };
        }
      };
    }};
  }
}

function mockAuth(t, { onPushRequest } = {}) {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    requests.push({ url, init });
    if (url.pathname === "/auth/v1/user") return json({ id: USER_ID, email: "push@example.invalid" });
    if (url.pathname === "/rest/v1/profiles") return json([PROFILE]);
    if (url.hostname === "fcm.googleapis.com" && onPushRequest) return onPushRequest(url, init);
    throw new Error("Unexpected fetch: " + url.href);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return requests;
}

function pushRequest(path, { method = "GET", origin = "https://kurosns.cc.cd", body, auth = true } = {}) {
  const headers = { origin, accept: "application/json" };
  if (auth) headers.authorization = "Bearer test-access-token";
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request("https://api.kurosns.cc.cd/api" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test("the public VAPID key endpoint allows both KURO SNS public origins", async () => {
  const vapid = await makeVapid();
  for (const origin of ["https://kurosns.cc.cd", "https://kuro2.cc.cd"]) {
    const response = await worker.fetch(pushRequest("/push/public-key", { origin, auth: false }), {
      ALLOWED_ORIGIN: "https://kurosns.cc.cd,https://kuro2.cc.cd", ...vapid
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal((await response.json()).publicKey, vapid.VAPID_PUBLIC_KEY);
  }
});

test("a signed-in device subscription is saved with its originating public domain", async t => {
  mockAuth(t);
  const db = new FakeD1();
  const subscription = await makeSubscription();
  const response = await worker.fetch(pushRequest("/push/subscriptions", {
    method: "POST", origin: "https://kuro2.cc.cd", body: { subscription }
  }), {
    ALLOWED_ORIGIN: "https://kurosns.cc.cd,https://kuro2.cc.cd",
    SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "test-key",
    DB_SOCIAL: db
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).registered, true);
  const insert = db.calls.find(call => call.sql.includes("INSERT INTO push_subscriptions"));
  assert.ok(insert);
  assert.equal(insert.args[1], USER_ID);
  assert.equal(insert.args[2], subscription.endpoint);
  assert.equal(insert.args[4], "https://kuro2.cc.cd");
  assert.equal(JSON.parse(insert.args[3]).keys.p256dh, subscription.keys.p256dh);
});

test("test push uses VAPID and encrypted aes128gcm delivery to the selected device", async t => {
  const vapid = await makeVapid();
  const subscription = await makeSubscription();
  let captured = null;
  const requests = mockAuth(t, {
    onPushRequest: async (url, init) => {
      captured = { url, init };
      return new Response(null, { status: 201 });
    }
  });
  const db = new FakeD1({
    pushRows: [{
      id: "sub-1", endpoint: subscription.endpoint,
      subscription_json: JSON.stringify(subscription), origin: "https://kurosns.cc.cd"
    }]
  });
  const response = await worker.fetch(pushRequest("/push/test", {
    method: "POST", body: { endpoint: subscription.endpoint }
  }), {
    ALLOWED_ORIGIN: "https://kurosns.cc.cd,https://kuro2.cc.cd",
    SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "test-key",
    DB_SOCIAL: db, ...vapid
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.sent, 1);
  assert.equal(result.registered, 1);
  assert.equal(captured.url.href, subscription.endpoint);
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.headers["Content-Encoding"], "aes128gcm");
  assert.match(captured.init.headers.Authorization, /^vapid t=/);
  assert.ok(captured.init.body instanceof Uint8Array);
  assert.ok(requests.some(request => request.url.pathname === "/auth/v1/user"));
});

test("push subscription endpoints still require account authentication", async () => {
  const response = await worker.fetch(pushRequest("/push/subscriptions", { method: "POST", auth: false }), {
    ALLOWED_ORIGIN: "https://kurosns.cc.cd", DB_SOCIAL: new FakeD1()
  });
  assert.equal(response.status, 401);
});

test("expired browser subscriptions are pruned after a provider 410 response", async t => {
  const vapid = await makeVapid();
  const subscription = await makeSubscription();
  const requests = mockAuth(t, { onPushRequest: async () => new Response(null, { status: 410 }) });
  const db = new FakeD1({
    pushRows: [{
      id: "sub-expired", endpoint: subscription.endpoint,
      subscription_json: JSON.stringify(subscription), origin: "https://kurosns.cc.cd"
    }]
  });
  const response = await worker.fetch(pushRequest("/push/test", {
    method: "POST", body: { endpoint: subscription.endpoint }
  }), {
    ALLOWED_ORIGIN: "https://kurosns.cc.cd,https://kuro2.cc.cd",
    SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "test-key",
    DB_SOCIAL: db, ...vapid
  });
  assert.equal(response.status, 502);
  assert.ok(db.calls.some(call => call.sql.includes("DELETE FROM push_subscriptions") && call.args.includes("sub-expired")));
  assert.ok(requests.length > 0);
});

test("the Worker notification writer schedules Web Push only after creating the notification row", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("./kuro-sns-worker.js", import.meta.url), "utf8");
  const notificationWriter = source.slice(source.indexOf("async function notify("), source.indexOf("async function notifyMentions("));
  assert.ok(notificationWriter.indexOf("INSERT INTO notifications") < notificationWriter.indexOf("pushSendViaSupabase"));
  assert.match(notificationWriter, /ctx\.waitUntil\(pushTask\)/);
});

test("the Supabase push bridge verifies Worker notifications and scopes non-caller call-clear authorization", async () => {
  const fs = await import("node:fs/promises");
  const source = await fs.readFile(new URL("./supabase/functions/send-chat-push/index.ts", import.meta.url), "utf8");
  assert.match(source, /type === "worker_notification"/);
  assert.match(source, /notificationId, targetUserId/);
  assert.match(source, /allowNonCallerClear: type === "call_clear"/);
  assert.match(source, /TTL: resolved\.payload\.requireInteraction === true \? 60 : 86400/);
});
