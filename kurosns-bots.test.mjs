import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL("./" + path, import.meta.url), "utf8");

test("Bot platform migration creates isolated Bot storage tables", () => {
  const sql = read("cloudflare/migrations/social/0015_bot_platform.sql");
  for (const table of ["bots", "bot_tokens", "bot_installations", "bot_commands", "bot_webhooks", "bot_api_rate_limits"]) {
    assert.match(sql, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"), table);
  }
  assert.match(sql, /token_hash TEXT NOT NULL UNIQUE/);
  assert.match(sql, /visibility IN \('private','public'\)/);
  assert.match(sql, /status IN \('draft','pending','approved','rejected','suspended','deleted'\)/);
  assert.match(sql, /PRIMARY KEY\(bot_id,bucket\)/);
});

test("Worker keeps Bot credentials separate and exposes scoped external APIs", () => {
  const worker = read("kuro-sns-worker.js");
  assert.ok(worker.includes("authorization.match(/^Bot\\s+"), "external Bot token scheme is required");
  assert.match(worker, /kurobot_/);
  assert.match(worker, /botSha256Hex\(token\)/);
  assert.match(worker, /bot_installations/);
  assert.match(worker, /permissions\.sendMessages/);
  assert.match(worker, /permissions\.readMessages/);
  assert.match(worker, /permissions\.useCommands/);
  assert.match(worker, /publicInstallRequest/);
  assert.match(worker, /visibility='public' AND status='approved'/);
  assert.match(worker, /await isBotReviewer\(user,env\)/);
});

test("Webhook delivery uses encrypted secrets, HMAC signatures and bounded requests", () => {
  const worker = read("kuro-sns-worker.js");
  assert.match(worker, /BOT_WEBHOOK_ENCRYPTION_KEY/);
  assert.match(worker, /env\.KURO_SNS_NOTIFICATION_SECRET/);
  assert.match(worker, /kuro-sns-bot-webhook:v1:/);
  assert.match(worker, /AES-GCM/);
  assert.match(worker, /HMAC/);
  assert.match(worker, /x-kuro-bot-signature/);
  assert.match(worker, /AbortSignal\.timeout\(5000\)/);
  assert.match(worker, /redirect:"error"/);
  assert.match(worker, /event\.type!=="bot\.test"/);
});

test("Bot Portal and badges are available on desktop and mobile", () => {
  const page = read("bots/index.html");
  const script = read("bots/bots.js");
  assert.match(page, /Bot Developer Portal/);
  assert.match(page, /公開審査/);
  assert.match(script, /createForm/);
  assert.match(script, /\/bots\/directory/);
  for (const path of ["index.html", "mobile/index.html"]) {
    assert.match(read(path), /href="\/bots\/"/, path);
  }
  for (const path of ["assets/js/features/community.js", "mobile/assets/js/features/community.js"]) {
    assert.match(read(path), /community-bot-badge/, path);
  }
});
