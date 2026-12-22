import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL("./" + path, import.meta.url), "utf8");

test("GitHub integrations are stored per Bot and per repository", () => {
  const sql = read("cloudflare/migrations/social/0016_bot_github_integrations.sql");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS bot_integrations/);
  assert.match(sql, /UNIQUE\(bot_id,provider,repository_full_name\)/);
  assert.match(sql, /secret_ciphertext TEXT NOT NULL/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS bot_integration_deliveries/);
  assert.match(sql, /UNIQUE\(integration_id,delivery_id\)/);
  assert.match(sql, /status IN \('processing','delivered','ignored','failed'\)/);
});

test("GitHub webhook validates GitHub signatures and delivery IDs before processing", () => {
  const worker = read("kuro-sns-worker.js");
  assert.match(worker, /handleGithubBotIntegrationWebhook/);
  assert.match(worker, /x-hub-signature-256/);
  assert.match(worker, /x-github-delivery/);
  assert.match(worker, /x-github-event/);
  assert.match(worker, /botDecryptSecret\(env,integration\.secret_ciphertext,integration\.secret_iv\)/);
  assert.match(worker, /bot_integration_deliveries/);
  assert.ok(worker.includes("ON CONFLICT(integration_id,delivery_id) DO NOTHING RETURNING id"));
  assert.ok(worker.includes("status='failed' RETURNING id"));
  assert.match(worker, /status='delivered'/);
  assert.match(worker, /status='ignored'/);
});

test("Issue assignments and pull-request review events notify without filtering by assignee", () => {
  const worker = read("kuro-sns-worker.js");
  assert.match(worker, /issues:new Set\(\["opened","edited","assigned","unassigned"/);
  assert.match(worker, /pull_request:new Set\(\["opened","edited","assigned","unassigned","review_requested"/);
  assert.match(worker, /担当者: /);
  assert.match(worker, /sendGithubBotCommunityMessage/);
  assert.match(worker, /permissions_json/);
});

test("Bot Portal supports multiple GitHub repositories per Bot and channel routing", () => {
  const html = read("bots/index.html");
  const script = read("bots/bots.js");
  assert.match(html, /20261222-profileupload1/);
  assert.match(script, /GitHub連携/);
  assert.match(script, /integration-options/);
  assert.match(script, /owner\/repository/);
  assert.match(script, /Payload URL/);
  assert.match(script, /Secretをコピー/);
  assert.match(script, /rotate-secret/);
  assert.match(script, /通知先チャンネル/);
});

test("GitHub integration documentation describes repository webhook setup", () => {
  const docs = read("cloudflare/README.md");
  assert.match(docs, /0016_bot_github_integrations\.sql/);
  assert.match(docs, /Settings → Webhooks → Add webhook/);
  assert.match(docs, /X-Hub-Signature-256/);
});

test("GitHub notification channels are selectable from active send-enabled Bot installations", () => {
  const worker = read("kuro-sns-worker.js");
  const optionsStart = worker.indexOf('if(subpath==="integration-options"&&method==="GET")');
  const optionsEnd = worker.indexOf('if(subpath==="integrations"&&method==="GET")', optionsStart);
  assert.ok(optionsStart >= 0 && optionsEnd > optionsStart);
  const optionsHandler = worker.slice(optionsStart, optionsEnd);
  assert.match(optionsHandler, /bot_installations/);
  assert.match(optionsHandler, /status='active'/);
  assert.match(optionsHandler, /sendMessages/);
  assert.match(optionsHandler, /WHERE c\.id IN/);
  assert.doesNotMatch(optionsHandler, /community_members/);

  const createStart = worker.indexOf('if(subpath==="integrations"&&method==="POST")');
  const createEnd = worker.indexOf('const githubIntegrationMatch', createStart);
  assert.ok(createStart >= 0 && createEnd > createStart);
  const createHandler = worker.slice(createStart, createEnd);
  assert.match(createHandler, /bot_installations/);
  assert.match(createHandler, /sendMessages/);
  assert.doesNotMatch(createHandler, /community_members/);
});

test("Bot Portal groups eligible destination channels by community", () => {
  const html = read("bots/index.html");
  const script = read("bots/bots.js");
  assert.match(html, /20261222-profileupload1/);
  assert.match(script, /document\.createElement\("optgroup"\)/);
  assert.match(script, /Botをコミュニティに追加すると選択できます/);
  assert.match(script, /先にBotをコミュニティへ追加/);
  assert.match(script, /Botを追加してチャンネルを読み込む/);
  assert.match(script, /function canInstallBotToCommunity/);
  assert.match(script, /permissions\.manageMembers===true/);
  assert.match(script, /permissions:\{readMessages:false,sendMessages:true,useCommands:false\}/);
  assert.match(script, /await selectBot\(selectedBotId\)/);
  assert.match(script, /Botを追加してチャンネルを読み込む/);
  assert.match(script, /canInstallBotToCommunity/);
  assert.match(script, /permissions:\{readMessages:false,sendMessages:true,useCommands:false\}/);
  assert.match(script, /await selectBot\(selectedBotId\)/);
});
