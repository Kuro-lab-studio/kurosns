const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "kuro-sns.html"), "utf8");

test("community settings exposes Discord-style management sections", () => {
  for (const section of ["overview", "channels", "roles", "members", "invites", "moderation", "notifications", "danger"]) {
    assert.match(html, new RegExp("\\['" + section + "'"));
  }
});

test("community settings persists categories, role permissions and custom role assignments locally", () => {
  assert.match(html, /COMMUNITY_SETTINGS_KEY='kuro-community-settings-v1'/);
  assert.match(html, /function readCommunitySettings/);
  assert.match(html, /function writeCommunitySettings/);
  assert.match(html, /customRoles:\[\],memberCustomRoles:\{\}/);
});

test("channel and message controls respect configured permissions", () => {
  assert.match(html, /function canManageChannels\(community\)/);
  assert.match(html, /hasCommunityPermission\(community,'sendMessages'\)/);
  assert.match(html, /hasCommunityPermission\(community,'attachFiles'\)/);
});

test("local moderation settings are checked before message send", () => {
  for (const rule of ["bannedWords", "blockLinks", "mentionLimit", "slowModeSeconds"]) {
    assert.ok(html.includes(rule), "missing moderation rule: " + rule);
  }
  assert.match(html, /async function cSend\(payload\)/);
});

test("existing community management actions remain available", () => {
  for (const method of ["API.updateCommunity", "API.createChannel", "API.updateChannel", "API.deleteChannel", "API.setRole", "API.resetInvite", "API.unban", "API.leaveCommunity", "API.deleteCommunity"]) {
    assert.ok(html.includes(method), "missing existing operation: " + method);
  }
});


test("community notifications support channel overrides and permission-gated desktop alerts", () => {
  assert.match(html, /notificationMode:'(?:all|mentions)',channelNotifications:\{\},desktopNotifications:false/);
  assert.match(html, /function notifyCommunityMessageUpdates\(messages,community,channel\)/);
  assert.match(html, /window\.Notification\.permission==='granted'/);
  assert.match(html, /settings\.channelNotifications\[String\(channel\.id\)\]/);
  assert.match(html, /ブラウザ通知を許可/);
  assert.match(html, /ページを閉じた状態でのプッシュ通知.*未対応/);
});

test("analytics dashboard is not added to community settings", () => {
  assert.doesNotMatch(html, /\['analytics'/);
});


test("local community messages keep their author and respect moderation permissions", () => {
  assert.match(html, /chMessages:async i=>\{/);
  assert.match(html, /const mine=m\.uid!=null\?String\(m\.uid\)===String\(d\.user\.id\):String\(m\.handle\|\|''\)===String\(d\.user\.handle\|\|''\)/);
  assert.match(html, /canDelete:mine\|\|canModerate/);
  assert.match(html, /sendChMessage:async\(i,b\)=>mut\(d=>\{const message=\{id:uid\(\),uid:d\.user\.id/);
  assert.match(html, /if\(b\.replyTo\)message\.replyTo=b\.replyTo/);
  assert.match(html, /reactChMessage:async\(ch,id,emoji\)=>mut/);
});


test("community settings no longer exposes audit or backup tools", () => {
  assert.doesNotMatch(html, /\['audit'/);
  assert.doesNotMatch(html, /\['backup'/);
  assert.doesNotMatch(html, /function renderAudit/);
  assert.doesNotMatch(html, /function renderBackup/);
  assert.doesNotMatch(html, /function createCommunityBackupData/);
  assert.doesNotMatch(html, /function restoreCommunityBackupData/);
});

test("owners can create, edit and delete custom colored roles with individual permissions", () => {
  assert.match(html, /function renderRoles\(\)/);
  assert.match(html, /settingButton\('ロールを作成'/);
  assert.match(html, /const customRoles=roles\.filter\(role=>!role\.isBuiltIn\)/);\n  assert.match(html, /await API\.createCommunityRole\(c\.id,\{name,color:createColor,permissions\}\)/);
  assert.match(html, /const makePalette=\(initial,onSelect\)=>/);
  assert.match(html, /community-settings-palette-color/);
  assert.match(html, /aria-pressed/);
  assert.match(html, /role\.permissions=Object\.fromEntries/);
  assert.match(html, /settings\.customRoles=settings\.customRoles\.filter/);
  assert.match(html, /customRoles\.length>=50/);
});

test("members can receive multiple custom roles and permissions combine with standard roles", () => {
  assert.match(html, /memberCustomRoles\[String\(member\.id\)\]/);
  assert.match(html, /current\.add\(String\(role\.id\)\)/);
  assert.match(html, /function getCommunityCustomRoles/);
  assert.match(html, /getCommunityCustomRoles\(community,memberId\)\.some/);
});

test("community settings and channel management are visible only to owners and admins", () => {
  assert.match(html, /id="community-settings-button"[^>]*hidden/);
  assert.match(html, /\$\('#community-settings-button'\)\.hidden=!canManageCommunity\(community\)/);
  assert.match(html, /const canManageCommunity=c=>!!c&&\(c\.role==='owner'\|\|c\.role==='admin'\)/);
  assert.match(html, /function canManageChannels\(community\)\{return isAdmin\(community\)&&hasCommunityPermission\(community,'manageChannels'\)\}/);
  assert.match(html, /function openCommSettings\(\)\{[\s\S]*if\(!c\|\|!canManageCommunity\(c\)\)return/);
  assert.match(html, /function openChSettings\(x\)\{[\s\S]*if\(!community\|\|!canManageChannels\(community\)\)return/);
});


test("community replies can jump to the referenced message when it is loaded", () => {
  assert.match(html, /function jumpToCommunityMessage\(messageId\)/);
  assert.match(html, /data-community-message-id/);
  assert.match(html, /返信元メッセージへ移動/);
});

test("community mentions are visually highlighted without interpreting message text as HTML", () => {
  assert.match(html, /function highlightCommunityMentions\(container,text\)/);
  assert.match(html, /document\.createTextNode\(value\.slice/);
  assert.match(html, /community-mention/);
});

test("community message reactions and reply metadata are rendered", () => {
  assert.match(html, /function appendCommunityReactions\(message,target,ch\)/);
  assert.match(html, /message\.reactions\|\|\{\}/);
  assert.match(html, /m\.replyTo\.id\)jumpToCommunityMessage/);
});


test("community reaction controls can show the names of reacting members", () => {
  assert.match(html, /C\.mem\.find\(member=>String\(member\.id\)===id\)/);
  assert.match(html, /community-reaction-users/);
  assert.match(html, /リアクションした人: /);
});

test("community history uses cursor pagination and preserves scroll position", () => {
  assert.match(html, /communityMessageNext=null/);
  assert.match(html, /const merged=new Map\(communityMessagesCache\.map\(message=>\[String\(message\.id\),message\]\)\)/);
  assert.match(html, /pageItems\.forEach\(message=>merged\.set\(String\(message\.id\),message\)\)/);
  assert.match(html, /communityMessagesCache=\[\.\.\.merged\.values\(\)\]\.sort\(/);
  assert.match(html, /if\(preserveScroll\)box\.scrollTop=Math\.max\(0,oldTop\+\(box\.scrollHeight-oldHeight\)\)/);
  assert.match(html, /loadChMsgs\(\{older:true,preserveScroll:true\}\)/);
  assert.match(html, /過去のメッセージを読み込む/);
});

test("direct-message history uses cursor pagination", () => {
  assert.match(html, /chatMessageNext=null/);
  assert.match(html, /API\.messages\(selectedConversationId,olderPage\?chatMessageNext:null\)/);
  assert.match(html, /new Map\(chatMessagesCache\.map\(message=>\[String\(message\.id\),message\]\)\)/);
  assert.match(html, /pageItems\.forEach\(message=>mergedMessages\.set\(String\(message\.id\),message\)\)/);
  assert.match(html, /chatMessagesCache=\[\.\.\.mergedMessages\.values\(\)\]\.sort\(/);
  assert.match(html, /loadMsgs\(\{older:true,preserveScroll:true\}\)/);
});

test("opened community and direct-message conversations refresh periodically without replacing a stable scroll position", () => {
  assert.match(html, /function currentLiveSyncInterval\(view\)/);
  assert.match(html, /if\(view==='chat'\|\|view==='community'\)return connected\?30000:8000/);
  assert.match(html, /async function syncActiveData\(options=\{\}\)/);
  assert.match(html, /if\(conv&&\$\('#view-chat'\)\.classList\.contains\('convopen'\)\)jobs\.push\(loadMsgs\(\{silent:true\}\)\)/);
  assert.match(html, /setInterval\(\(\)=>\{syncActiveData\(\)\.catch\(/);
  assert.match(html, /wasAtBottom/);
});

test("community mention notifications match the complete account handle", () => {
  assert.match(html, /function communityMessageMentionsMe\(text\)/);
  assert.match(html, /communityMessageMentionsMe\(message\.text\)/);
});


test("silent direct-message refresh replaces the old message DOM before rendering changed results", () => {
  assert.match(html, /if\(!silent\)body\.innerHTML=''/);
  assert.match(html, /body\.innerHTML='';\s*lastChatMessageKey=chatMessageKey;lastChatMessageSignature=chatSignature/);
});


test("official community is visible to every member and an opted-out user can rejoin", () => {
  assert.match(html, /joinOfficialCommunity:\(\)=>R\('POST','\/communities\/official\/join'\)/);
  assert.match(html, /C\.available=Array\.isArray\(response&&response\.available\)/);
  assert.match(html, /公式コミュニティに再参加/);
  assert.match(html, /c\.official\?' · 公式'/);
});

test("official community administrator is resolved from the kuro_admin Supabase profile", () => {
  const worker = fs.readFileSync(path.join(__dirname, "kuro-sns-worker.js"), "utf8");
  assert.match(worker, /OFFICIAL_COMMUNITY_ADMIN_HANDLE="kuro_admin"/);
  assert.match(worker, /username:"eq\."\+OFFICIAL_COMMUNITY_ADMIN_HANDLE/);
  assert.match(worker, /resolveOfficialCommunityAdminId\(env,token\)/);
  assert.match(worker, /UPDATE communities SET owner_id=\?,updated_at=\? WHERE id=\?/);
  assert.doesNotMatch(worker, /OFFICIAL_COMMUNITY_ADMIN_ID=/);
  assert.match(worker, /UPDATE community_members SET role_id=\? WHERE community_id=\? AND role_id=\? AND user_id<>\?/);
});


test("community administrators can manage roles and member moderation without gaining owner-only actions", () => {
  assert.match(html, /isOwner=c\.role==='owner',canManageRoles=isOwner\|\|c\.role==='admin'/);
  assert.match(html, /if\(canManageRoles&&String\(member\.id\)!==String\(ME\.id\)&&member\.role!=='owner'\)/);
  assert.match(html, /c\.official&&!isOwner/);
  assert.match(html, /if\(canManageRoles&&settingsHasCustomRoles\(c\)\)/);
});


test("community settings and channel mutations are server-restricted to owners and admins", () => {
  const worker = fs.readFileSync(path.join(__dirname, "kuro-sns-worker.js"), "utf8");
  assert.match(worker, /if\(!member\|\|!\["owner","admin"\]\.includes\(member\.name\)\)return bad\("コミュニティ編集権限がありません",403\)/);
  assert.match(worker, /if\(!member\|\|\(!\["owner","admin"\]\.includes\(member\.role\)&&!communityRoleAllows\(member,"manageChannels"\)\)\)return bad\("チャンネルを管理できる権限がありません",403\)/);
  assert.match(worker, /SELECT c\.community_id,r\.name AS role,r\.permissions_json FROM community_channels c JOIN community_members/);
  assert.match(worker, /function communityRoleAllows\(role,permission\)/);
  assert.match(worker, /!\["owner","admin"\]\.includes\(member\.role\)/);
});
