const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontendFeatures = ["home", "posts", "search", "community", "settings", "chat", "notifications", "profile", "calls"];
const html = [
  fs.readFileSync(path.join(__dirname, "index.html"), "utf8"),
  ...frontendFeatures.map(name => fs.readFileSync(path.join(__dirname, "assets/js/features", name + ".js"), "utf8")),
  fs.readFileSync(path.join(__dirname, "assets/js/core.js"), "utf8"),
  fs.readFileSync(path.join(__dirname, "assets/js/core-local-api.js"), "utf8")
].join("\n");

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

test("community moderation settings are stored on the server and hydrated for every member", () => {
  for (const rule of ["bannedWords", "blockLinks", "mentionLimit", "slowModeSeconds"]) {
    assert.ok(html.includes(rule), "missing moderation rule: " + rule);
  }
  assert.match(html, /const serverModeration=community&&community\.moderationSettings/);
  assert.match(html, /await API\.updateCommunity\(c\.id,\{moderationSettings\}\)/);
  assert.match(html, /c\.moderationSettings=result\.moderationSettings\|\|moderationSettings/);
  assert.match(html, /設定は全メンバーに適用されます/);
  assert.match(html, /async function cSend\(payload\)/);
  assert.doesNotMatch(html, /settings\.lastSentAt=now/);
});

test("existing community management actions remain available", () => {
  for (const method of ["API.updateCommunity", "API.createChannel", "API.updateChannel", "API.deleteChannel", "API.setRole", "API.resetInvite", "API.unban", "API.leaveCommunity", "API.deleteCommunity"]) {
    assert.ok(html.includes(method), "missing existing operation: " + method);
  }
});


test("community notifications support per-channel mention/reply settings and permission-gated desktop alerts", () => {
  assert.match(html, /notificationMode:'mentions',channelNotifications:\{\},desktopNotifications:false/);
  assert.match(html, /function notifyCommunityMessageUpdates\(messages,community,channel,mergeSeen=false\)/);
  assert.match(html, /window\.Notification\.permission==='granted'/);
  assert.match(html, /settings\.channelNotifications\[String\(channel\.id\)\]/);
  assert.match(html, /if\(!mentionsMe&&!isReply\)return/);
  assert.match(html, /ブラウザ通知を許可/);
  assert.match(html, /document\.visibilityState==='hidden'/);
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

test("owners and admins can create, edit and delete server-backed custom colored roles with individual permissions", () => {
  assert.match(html, /async function renderRoles\(\)/);
  assert.match(html, /settingButton\('＋ ロールを作成'/);
  assert.match(html, /const customRoles=roles\.filter\(role=>!role\.isBuiltIn\)/);
  assert.match(html, /await API\.createCommunityRole\(c\.id,\{name,color:createColor,permissions\}\)/);
  assert.match(html, /await API\.updateCommunityRole\(c\.id,role\.id,patch\)/);
  assert.match(html, /await API\.deleteCommunityRole\(c\.id,role\.id\)/);
  assert.match(html, /const makePalette=\(initial,onSelect\)=>/);
  assert.match(html, /community-settings-palette-color/);
  assert.match(html, /aria-pressed/);
  assert.match(html, /patch\.permissions=Object\.fromEntries\(COMMUNITY_PERMISSION_ITEMS\.map/);
  assert.match(html, /customRoles\.length>=50/);
});

test("members receive server-managed community role IDs and effective permissions combine role permissions with built-in rules", () => {
  assert.match(html, /function resolveCommunityRole\(member,communityId=C\.cid\)/);
  assert.match(html, /const roleId=member\.roleId\|\|member\.role_id/);
  assert.match(html, /function communityRoleBadgeData\(member,communityId=C\.cid\)/);
  assert.match(html, /function hasCommunityPermission\(community,permission\)/);
  assert.match(html, /const serverPermissions=community\.permissions/);
  assert.match(html, /const hasServerPermissions=Object\.prototype\.hasOwnProperty\.call\(community,'permissions'\)/);
  assert.match(html, /return serverPermissions\.all===true/);
  assert.doesNotMatch(html, /return getCommunityCustomRoles\(community,memberId\)\.some/);
  assert.match(html, /await API\.setRole\(c\.id,member\.id,select\.value\)/);
});

test("community settings and channel management are restricted to owners, admins and explicitly permitted channel managers", () => {
  assert.match(html, /const canManageCommunity=c=>!!c&&\(\(typeof ME!=='undefined'&&ME&&ME\.superAdmin\)\|\|c\.role==='owner'\|\|c\.role==='admin'\)/); // [2026-12-15] スーパー管理者も可
  assert.match(html, /function canManageChannels\(community\)\{return !!community&&hasCommunityPermission\(community,'manageChannels'\)\}/);
  assert.match(html, /const canAccessCommunitySettings=c=>!!c&&\(canManageCommunity\(c\)\|\|\['manageChannels','manageMembers','manageInvites','moderateMessages'\]/);
  assert.match(html, /function openCommSettings\(\)\{[\s\S]*if\(!c\|\|!canAccessCommunitySettings\(c\)\)return/);
  assert.match(html, /\$\('#cheadbtn'\)\.onclick=openCommSettings/);
  assert.match(html, /if\(canManageChannels\(community\)\)\{[\s\S]*openChSettings\(x\)/);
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

test("direct-message history uses cursor pagination and normalizes sender identity while merging pages", () => {
  assert.match(html, /chatMessageNext=null/);
  assert.match(html, /API\.messages\(selectedConversationId,olderPage\?chatMessageNext:null\)/);
  assert.match(html, /new Map\(chatMessagesCache\.map\(message=>\[String\(message\.id\),message\]\)\)/);
  assert.match(html, /pageItems\.forEach\(message=>\{/);
  assert.match(html, /const normalized=\{\.\.\.message,mine:message\.mine===true/);
  assert.match(html, /mergedMessages\.set\(String\(normalized\.id\),normalized\)/);
  assert.match(html, /chatMessagesCache=\[\.\.\.mergedMessages\.values\(\)\]\.sort\(/);
  assert.match(html, /loadMsgs\(\{older:true,preserveScroll:true\}\)/);
});

test("opened community and direct-message conversations use realtime reconnect catch-up without periodic polling or scroll jumps", () => {
  assert.match(html, /async function syncActiveData\(options=\{\}\)/);
  assert.match(html, /if\(String\(options\.reason\|\|'\'\)!=='realtime-connected'\)return false/);
  assert.match(html, /else if\(view==='chat'\)jobs\.push\(syncNewChatMessages\(\)\)/);
  assert.match(html, /else if\(view==='community'&&C\.cid&&C\.chid\)jobs\.push\(syncNewCommunityMessages\(\)\)/);
  assert.match(html, /function startLiveSync\(\)\{\s*\/\/ 定期的なデータ同期は廃止/);
  assert.doesNotMatch(html, /setInterval\(\(\)=>\{syncActiveData\(\)/);
  assert.match(html, /wasAtBottom/);
});

test("community mention notifications match the complete account handle", () => {
  assert.match(html, /function communityMessageMentionsMe\(text\)/);
  assert.match(html, /communityMessageMentionsMe\(message\.text\)/);
});


test("silent direct-message refresh replaces the old message DOM before rendering changed results", () => {
  assert.match(html, /if\(!silent\)body\.innerHTML=''/);
  assert.match(html, /function renderChatMessageWindow\(body,messages,filtered,[\s\S]*?body\.replaceChildren\(\)/);
  assert.match(html, /lastChatMessageKey=chatMessageKey;lastChatMessageSignature=chatSignature/);
});


test("official community is returned as an available community and opted-out users can rejoin", () => {
  assert.match(html, /joinOfficialCommunity:\(\)=>R\('POST','\/communities\/official\/join'\)/);
  assert.match(html, /C\.available=Array\.isArray\(response&&response\.available\)/);
  assert.match(html, /const official=\(C\.available\|\|\[\]\)\.find\(item=>item&&item\.official\)/);
  assert.match(html, /official&&API\.joinOfficialCommunity/);
  assert.match(html, /公式コミュニティに再参加/);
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


test("community administrators can manage roles without gaining owner-only assignment and transfer actions", () => {
  assert.match(html, /isOwner=c\.role==='owner',canManageRoles=isOwner\|\|c\.role==='admin'/);
  assert.match(html, /const canAssignRole=!member\.isBot&&canManageRoles&&hasCommunityPermission\(c,'manageMembers'\)&&String\(member\.id\)!==String\(ME\.id\)&&member\.role!=='owner'/);
  assert.match(html, /if\(!member\.isBot&&c\.role==='owner'&&String\(c\.id\)!=='kuro-sns-official-v1'/);
  assert.match(html, /if\(!community\|\|\(!canEditCommunity&&!canReviewRequests\)\)/);
});


test("server enforces the effective permission flags for channel and member moderation", () => {
  const worker = fs.readFileSync(path.join(__dirname, "kuro-sns-worker.js"), "utf8");
  assert.match(worker, /if\(hasGeneralChanges&&!isSuperAdmin\(u\)&&\(!member\|\|!\["owner","admin"\]\.includes\(member\.name\)\)\)return bad\("コミュニティ編集権限がありません",403\)/);
  assert.match(worker, /if\(!isSuperAdmin\(u\)&&!communityRoleAllows\(member,"manageChannels"\)\)/);
  assert.match(worker, /if\(!isSuperAdmin\(u\)&&!communityRoleAllows\(actor,"manageMembers"\)\)/);
  assert.match(worker, /if\(!isSuperAdmin\(u\)&&!communityRoleAllows\(member,"moderateMessages"\)\)/);
  assert.match(worker, /if\(!isSuperAdmin\(u\)&&!communityRoleAllows\(member,"sendMessages"\)\)/);
  assert.match(worker, /if\(!isSuperAdmin\(u\)&&\(media\.length>0\|\|sticker\)&&!communityRoleAllows\(member,"attachFiles"\)\)/);
  assert.match(worker, /function communityRoleAllows\(role,permission\)/);
});

test("custom managers can open only the sections granted by their server role", () => {
  assert.match(html, /const canAccessCommunitySettings=c=>!!c&&\(canManageCommunity\(c\)\|\|\['manageChannels','manageMembers','manageInvites','moderateMessages'\]/);
  assert.match(html, /if\(!adm\).*基本情報/);
  assert.match(html, /if\(!hasCommunityPermission\(c,'manageInvites'\)\)return/);
  assert.match(html, /if\(!canManageRoles&&!hasCommunityPermission\(c,'manageMembers'\)\)/);
  assert.match(html, /if\(canManageMembers\)\{/);
  assert.match(html, /targetRoleName==='member'/);
});


test("server applies banned words, link blocking, mention limits and slow mode to every channel post type", () => {
  const worker = fs.readFileSync(path.join(__dirname, "kuro-sns-worker.js"), "utf8");
  assert.match(worker, /function normalizeCommunityModerationSettings\(value\)/);
  assert.match(worker, /async function checkCommunityPostModeration\(env,communityId,channelId,userId,text,at=now\(\)\)/);
  assert.match(worker, /禁止ワードが含まれているため送信できません/);
  assert.match(worker, /URLを含む投稿はこのコミュニティでは送信できません/);
  assert.match(worker, /1投稿あたりのメンション上限を超えています/);
  assert.match(worker, /スローモード中です/);
  assert.match(worker, /moderationFailure=await checkCommunityPostModeration/);
  assert.match(worker, /SELECT created_at FROM community_messages WHERE channel_id=\? AND author_id=\?/);
});
