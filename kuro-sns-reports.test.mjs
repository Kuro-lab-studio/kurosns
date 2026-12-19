import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("report submission supports approved target types and validates the target", () => {
  const worker = read("./kuro-sns-worker.js");
  assert.match(worker, /REPORT_TARGET_TYPES=new Set\(\["post","comment","story","dm","group_message","community_message","user"\]\)/);
  assert.match(worker, /getReportTarget\(env,u,type,targetId,true\)/);
  assert.match(worker, /この内容は既に通報されています/);
  assert.match(worker, /通報回数の上限に達しました/);
});

test("report status and content-removal endpoints enforce server-side admin checks", () => {
  const worker = read("./kuro-sns-worker.js");
  assert.match(worker, /hasReportModerationAccess\(u,env\)/);
  assert.match(worker, /通報を管理する権限がありません/);
  assert.match(worker, /functions\/v1\/admin-console/);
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
  assert.match(read("./assets/js/features/chat.js"), /conv\.group\?'group_message':'dm'/);
  assert.match(read("./assets/js/features/community.js"), /KuroSNSReportContent\('community_message'/);
});

test("report moderation uses the canonical KUROLAB admin role, not a separate Worker allowlist", () => {
  const worker = read("./kuro-sns-worker.js");
  const accessCheck = worker.match(/async function hasReportModerationAccess\(u,env\)[\s\S]*?\n}/)?.[0] || "";
  assert.match(accessCheck, /functions\/v1\/admin-console/);
  assert.match(accessCheck, /action:"check_admin_access"/);
  assert.match(accessCheck, /"moderator","admin","owner"/);
  assert.doesNotMatch(accessCheck, /REPORT_ADMIN_HANDLES|REPORT_ADMIN_USER_IDS/);
});

test("moderation deletion requires a reason and persists one author notice", () => {
  const worker = read("./kuro-sns-worker.js");
  const desktopNotifications = read("./assets/js/features/notifications.js");
  const mobileNotifications = read("./mobile/assets/js/features/notifications.js");
  assert.match(worker, /MODERATION_DELETE_REASON_LABELS/);
  assert.match(worker, /removalReasonCode/);
  assert.match(worker, /legacyResolutionNote/);
  assert.match(worker, /通報内容の確認と運営による審査の結果、削除が必要と判断されました/);
  assert.match(worker, /moderation_notification_outbox/);
  assert.match(worker, /INSERT OR IGNORE INTO notifications/);
  assert.match(worker, /moderation-delete:/);
  assert.match(worker, /flushModerationNotificationOutbox/);
  assert.match(desktopNotifications, /kind==='moderation'/);
  assert.match(mobileNotifications, /kind==='moderation'/);
});

test("standalone KURO SNS report admin page is removed in favour of Kuroadmin", () => {
  assert.equal(fs.existsSync(new URL("./admin/reports/index.html", import.meta.url)), false);
  assert.doesNotMatch(read("./assets/js/features/settings.js"), /admin\/reports/);
});
