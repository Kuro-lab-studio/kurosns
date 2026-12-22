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

test("Bot profiles use isolated handles and share the normal profile experience", () => {
  const migration = read("cloudflare/migrations/social/0017_bot_public_profiles.sql");
  assert.match(migration, /ADD COLUMN handle TEXT NOT NULL DEFAULT ''/);
  assert.match(migration, /ADD COLUMN banner_url TEXT NOT NULL DEFAULT ''/);
  assert.match(migration, /ADD COLUMN website_url TEXT NOT NULL DEFAULT ''/);
  assert.match(migration, /ADD COLUMN social_links_json TEXT NOT NULL DEFAULT '\{\}'/);
  assert.match(migration, /UPDATE bots[\s\S]*SET handle=/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_bots_handle/);

  const worker = read("kuro-sns-worker.js");
  assert.match(worker, /function botProfileFromRow/);
  assert.match(worker, /async function getBotProfilesByUserIds/);
  assert.match(worker, /handle="bot_"/);
  assert.match(worker, /requestedHandle=String\(x\[1\]\|\|""\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(worker, /visibility='public' AND status='approved'/);
  assert.match(worker, /botProfiles\.get\(String\(row\.author_id\)\)/);
  assert.match(worker, /const installedBots=botRows\.map/);
  assert.match(worker, /bannerUrl:bot\.banner_url/);
  assert.match(worker, /websiteUrl:bot\.website_url/);
  assert.match(worker, /socialLinks:botSocialLinksFromRow\(bot\)/);

  const portal = read("bots/bots.js");
  assert.match(portal, /BotユーザーID（変更不可）/);
  assert.match(portal, /botBanner/);
  assert.match(portal, /botWebsite/);
  assert.match(portal, /botSocialX/);
  assert.match(portal, /socials:/);
  assert.match(read("bots/index.html"), /id="newBanner"/);

  for (const path of ["assets/js/features/profile.js", "mobile/assets/js/features/profile.js"]) {
    const profile = read(path);
    assert.match(profile, /profile-bot-badge/);
    assert.match(profile, /canEditHumanProfile=!!u\.isMe&&!u\.isBot/);
    assert.match(profile, /u\.isBot\?\{items:\[\]\}:await API\.feed/);
  }
  for (const path of ["assets/js/features/community.js", "mobile/assets/js/features/community.js"]) {
    const community = read(path);
    assert.match(community, /members\.filter\(m=>m\.isBot\)/);
    assert.match(community, /if\(!self&&!m\.isBot\)/);
  }
  for (const path of ["assets/js/features/search.js", "mobile/assets/js/features/search.js"]) {
    assert.match(read(path), /item\.isBot/);
  }
});


test("Bot Portal lets owners upload Bot icons and banners through the normal profile avatar storage", () => {
  const portal = read("bots/bots.js");
  assert.ok(portal.includes('supabaseClient.storage.from("avatars").upload'));
  assert.ok(portal.includes('supabaseClient.storage.from("avatars").getPublicUrl'));
  assert.ok(portal.includes('"image/jpeg":"jpg","image/png":"png","image/webp":"webp"'));
  assert.ok(portal.includes("5*1024*1024"));
  assert.ok(portal.includes('addImageUploader($("newIcon").parentElement,$("newIcon"))'));
  assert.ok(portal.includes('addImageUploader($("newBanner").parentElement,$("newBanner"))'));
  assert.ok(portal.includes("addImageUploader(icon,iconInput);addImageUploader(banner,bannerInput)"));
  assert.ok(portal.includes("await waitForImageUploads()"));
  assert.ok(read("bots/index.html").includes("20261222-profileupload1"));
});

test("Private Bot profile visibility is checked against the separate community database", () => {
  const worker = read("kuro-sns-worker.js");
  assert.match(worker, /SELECT community_id FROM bot_installations WHERE bot_id=\? AND status='active'/);
  assert.match(worker, /SELECT 1 AS ok FROM community_members WHERE user_id=\? AND community_id IN \(/);
  assert.doesNotMatch(worker, /JOIN community_members cm ON cm\.community_id=bi\.community_id/);
  assert.match(worker, /if\(!canView&&env\.DB_COMMUNITY&&\["draft","approved"\]\.includes\(String\(botRow\.status\)\)\)/);
  assert.match(worker, /if\(!isOwner\)return bad\("Botプロフィールを編集できるのは作成者のみです",403\)/);
  assert.match(worker, /items:rows\.map\(row=>\(\{\.\.\.row,iconUrl:row\.icon_url\|\|\"\",bannerUrl:row\.banner_url\|\|\"\",websiteUrl:row\.website_url\|\|\"\",socialLinks:botSocialLinksFromRow\(row\)\}\)\)/);
  assert.match(worker, /permissions:botPermissionSet\(JSON\.parse\(row\.permissions_json\|\|\"\{\}\"\)\)/);
});
