import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("report submission supports approved target types and validates the target", () => {
  const worker = read("./kuro-sns-worker.js");
  assert.match(worker, /REPORT_TARGET_TYPES=new Set\(\["post","comment","story","dm","group_message","community_message","user"\]\)/);
  assert.match(worker, /getReportTarget\(env,u,type,targetId,!isReportAdmin\(u,env\)\)/);
  assert.match(worker, /この内容は既に通報されています/);
  assert.match(worker, /通報回数の上限に達しました/);
});

test("report status and content-removal endpoints enforce server-side admin checks", () => {
  const worker = read("./kuro-sns-worker.js");
  assert.match(worker, /通報を管理する権限がありません/);
  assert.match(worker, /UPDATE reports SET status=\?,reviewed_by=\?,reviewed_at=\?,resolution_note=\?/);
  assert.match(worker, /removeReportedContent\(env,u,report\)/);
});

test("social migration adds detail and review metadata without recreating reports", () => {
  const migration = read("./cloudflare/migrations/social/0013_reports_moderation.sql");
  for (const column of ["details", "reviewed_by", "reviewed_at", "resolution_note"]) {
    assert.match(migration, new RegExp("ADD COLUMN " + column));
  }
  assert.doesNotMatch(migration, /DROP TABLE|CREATE TABLE\s+reports/i);
});

test("report entry points are wired into post, story, chat and community features", () => {
  assert.match(read("./assets/js/core.js"), /window\.KuroSNSReportContent=async function/);
  assert.match(read("./assets/js/features/posts.js"), /KuroSNSReportContent\('post'/);
  assert.match(read("./assets/js/features/posts.js"), /KuroSNSReportContent\('user'/);
  assert.match(read("./assets/js/features/home.js"), /KuroSNSReportContent\('story'/);
  assert.match(read("./assets/js/features/chat.js"), /group_message\?'group_message':'dm'/);
  assert.match(read("./assets/js/features/community.js"), /KuroSNSReportContent\('community_message'/);
});

test("report admin permission uses its own Worker allowlist, not the retired global admin", () => {
  const worker = read("./kuro-sns-worker.js");
  assert.match(worker, /function isReportAdmin\(u,env\)/);
  assert.match(worker, /REPORT_ADMIN_HANDLES/);
  assert.match(worker, /reportAdmin:isReportAdmin\(u,env\)/);
  assert.doesNotMatch(worker, /SUPER_ADMIN_HANDLES=new Set\(\["ryooooooooyaaaaaaaa"\]\)/);
});
test("admin report centre checks the server-verified report-admin flag", () => {
  const admin = read("./admin/reports/index.html");
  assert.match(admin, /meta name="robots" content="noindex,nofollow"/);
  assert.match(admin, /me\.reportAdmin!==true/);
  assert.match(admin, /PATCH/);
  assert.match(read("./assets/js/features/settings.js"), /ME&&ME\.reportAdmin===true/);
});
