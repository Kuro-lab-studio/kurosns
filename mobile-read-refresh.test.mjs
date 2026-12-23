import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const read = path => fs.readFileSync(new URL("./" + path, import.meta.url), "utf8");

// Issue #66: core.js が呼ぶ関数が feature loader に登録されておらず ReferenceError になっていた。
// 「/* KURO SNS lazy feature: <feature>.<fn> */」で宣言された関数が、
// (1) その feature モジュールから export され、(2) loader の functionFeatures に同じ feature で登録されていることを確認する。
for (const root of ["assets/js", "mobile/assets/js"]) {
  test(root + ": every lazy feature function declared in core.js is exported and registered in the feature loader", () => {
    const core = read(root + "/core.js");
    const loader = read(root + "/kuro-sns-feature-loader.js");
    const mapText = loader.match(/const functionFeatures = (\{.*\});/);
    assert.ok(mapText, "functionFeatures must exist");
    const functionFeatures = JSON.parse(mapText[1]);
    const declared = [...core.matchAll(/\/\* KURO SNS lazy feature: ([a-z]+)\.([A-Za-z0-9_$]+) \*\//g)].map(m => ({ feature: m[1], name: m[2] }));
    assert.ok(declared.length > 50, "lazy feature markers should be found");
    const problems = [];
    const sources = new Map();
    for (const { feature, name } of declared) {
      if (functionFeatures[name] !== feature) problems.push(name + ": loader maps it to " + functionFeatures[name] + ", core.js declares " + feature);
      if (!sources.has(feature)) sources.set(feature, read(root + "/features/" + feature + ".js"));
      const exported = new RegExp("export\\s+(async\\s+)?function\\s+" + name.replace(/\$/g, "\\$") + "\\b").test(sources.get(feature))
        || new RegExp("export\\s*\\{[^}]*\\b" + name.replace(/\$/g, "\\$") + "\\b").test(sources.get(feature));
      if (!exported) problems.push(name + ": not exported from features/" + feature + ".js");
    }
    assert.deepEqual(problems, []);
  });
}

test("mobile core.js catch-up refreshes read state through a function that the loader can resolve (#66)", () => {
  const core = read("mobile/assets/js/core.js");
  const loader = read("mobile/assets/js/kuro-sns-feature-loader.js");
  const notifications = read("mobile/assets/js/features/notifications.js");
  assert.match(core, /scheduleChatReadStateRefresh\(conversationId\)/);
  assert.match(loader, /"scheduleChatReadStateRefresh":"notifications"/);
  assert.match(notifications, /export function scheduleChatReadStateRefresh\(/);
});

async function loadNotificationsModule(globals) {
  Object.assign(globalThis, globals);
  const url = pathToFileURL(new URL("./mobile/assets/js/features/notifications.js", import.meta.url).pathname);
  return import(url.href + "?t=" + Math.random());
}

function chatEnv({ conv, messages, loadMsgs, open = true, remote = true }) {
  const classes = new Set(open ? ["active", "convopen"] : []);
  return {
    REMOTE: remote,
    conv,
    chatMessagesCache: messages,
    loadMsgs,
    $: selector => {
      assert.equal(selector, "#view-chat");
      return { classList: { contains: name => classes.has(name) } };
    }
  };
}

const GLOBAL_KEYS = ["REMOTE", "conv", "chatMessagesCache", "loadMsgs", "$"];
function resetGlobals() { for (const key of GLOBAL_KEYS) delete globalThis[key]; }

test("scheduleChatReadStateRefresh reloads messages when my DM message is still unread", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(resetGlobals);
  const calls = [];
  const mod = await loadNotificationsModule(chatEnv({
    conv: { id: "c1", group: false },
    messages: [{ id: "m1", mine: true }],
    loadMsgs: async options => { calls.push(options); }
  }));
  mod.scheduleChatReadStateRefresh("c1");
  t.mock.timers.tick(699);
  assert.equal(calls.length, 0, "waits 700ms before refreshing");
  t.mock.timers.tick(1);
  assert.deepEqual(calls, [{ silent: true, preserveScroll: true }]);
});

test("scheduleChatReadStateRefresh does nothing when every sent message is already read, or when the conversation changed or closed", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(resetGlobals);
  const calls = [];
  const loadMsgs = async () => { calls.push(1); };
  let mod = await loadNotificationsModule(chatEnv({ conv: { id: "c1", group: false }, messages: [{ mine: true, readAt: 1 }, { mine: false }, { mine: true, delivery: "failed" }], loadMsgs }));
  mod.scheduleChatReadStateRefresh("c1"); t.mock.timers.tick(700);
  assert.equal(calls.length, 0, "all my sent messages are read (or not mine / failed)");

  mod = await loadNotificationsModule(chatEnv({ conv: { id: "c2", group: false }, messages: [{ mine: true }], loadMsgs }));
  mod.scheduleChatReadStateRefresh("c1"); t.mock.timers.tick(700);
  assert.equal(calls.length, 0, "another conversation is open now");

  mod = await loadNotificationsModule(chatEnv({ conv: { id: "c1", group: false }, messages: [{ mine: true }], loadMsgs, open: false }));
  mod.scheduleChatReadStateRefresh("c1"); t.mock.timers.tick(700);
  assert.equal(calls.length, 0, "the conversation view is closed");

  mod = await loadNotificationsModule(chatEnv({ conv: { id: "c1", group: false }, messages: [{ mine: true }], loadMsgs, remote: false }));
  mod.scheduleChatReadStateRefresh("c1"); t.mock.timers.tick(700);
  mod.scheduleChatReadStateRefresh(""); t.mock.timers.tick(700);
  assert.equal(calls.length, 0, "local mode / empty id");
});

test("scheduleChatReadStateRefresh uses read counts for group chats and debounces repeated calls", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(resetGlobals);
  let calls = 0;
  const mod = await loadNotificationsModule(chatEnv({
    conv: { id: "g1", group: true },
    messages: [{ mine: true, readCount: 2, readTotal: 3 }],
    loadMsgs: async () => { calls++; }
  }));
  mod.scheduleChatReadStateRefresh("g1");
  t.mock.timers.tick(500);
  mod.scheduleChatReadStateRefresh("g1");
  t.mock.timers.tick(500);
  assert.equal(calls, 0, "the timer restarts on each call");
  t.mock.timers.tick(200);
  assert.equal(calls, 1, "only one reload for the burst");

  globalThis.chatMessagesCache = [{ mine: true, readCount: 3, readTotal: 3 }];
  mod.scheduleChatReadStateRefresh("g1");
  t.mock.timers.tick(700);
  assert.equal(calls, 1, "fully read group message needs no reload");
});

test("a failing read-state reload is only logged and never throws out of the timer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(resetGlobals);
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));
  const mod = await loadNotificationsModule(chatEnv({
    conv: { id: "c1", group: false },
    messages: [{ mine: true }],
    loadMsgs: async () => { throw new Error("network"); }
  }));
  mod.scheduleChatReadStateRefresh("c1");
  t.mock.timers.tick(700);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(warnings.length, 1);
});
