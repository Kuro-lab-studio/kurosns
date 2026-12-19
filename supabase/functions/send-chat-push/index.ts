import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const ALLOWED_ORIGINS = new Set([
  "https://kurosns.cc.cd",
  "https://www.kurosns.cc.cd",
  "https://kuro2.cc.cd"
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const corsHeaders = (origin: string | null) => ({
  ...(origin && ALLOWED_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-supabase-api-version, accept, accept-profile, content-profile, range",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});
function reply(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}
function uniqueIds(values: unknown[]) {
  return [...new Set(values.map(value => String(value || "")).filter(value => UUID_RE.test(value)))].slice(0, 200);
}
async function groupName(admin: any, groupId: string) {
  const { data } = await admin.from("group_conversations").select("name").eq("id", groupId).maybeSingle();
  return String(data?.name || "KURO グループチャット").slice(0, 80);
}
async function resolveEvent(admin: any, userId: string, event: Record<string, unknown>, authorization: string) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw Object.assign(new Error("通知イベントが正しくありません。"), { status: 400, code: "INVALID_EVENT" });
  }
  if (event.type === "test") {
    // Test notifications must be visible even while the user is testing from the open SNS page.
    return { recipientIds: [userId], title: "KURO", message: "KUROのプッシュ通知テストだよ", tag: "kuro-push-test-" + Date.now(), suppressWhenActive: false };
  }
  if (event.type === "sns_message") {
    const conversationId = String(event.conversationId || "");
    const conversationType = String(event.conversationType || "");
    const messageId = String(event.messageId || "");
    const requestedRecipientIds = uniqueIds(Array.isArray(event.allowedRecipientIds) ? event.allowedRecipientIds : []);
    if (!UUID_RE.test(conversationId) || !UUID_RE.test(messageId) ||
        !["dm", "group"].includes(conversationType) || requestedRecipientIds.length === 0) {
      throw Object.assign(new Error("チャット通知の情報が正しくありません。"), { status: 400, code: "INVALID_CHAT_EVENT" });
    }
    const verification = await fetch("https://api.kurosns.cc.cd/api/internal/push-targets", {
      method: "POST",
      headers: { "authorization": authorization, "content-type": "application/json", "accept": "application/json" },
      body: JSON.stringify({ messageId, conversationId, conversationType })
    });
    if (!verification.ok) {
      throw Object.assign(new Error("チャットの送信者と参加状態を確認できません。"), {
        status: verification.status === 401 ? 401 : verification.status === 403 ? 403 : 503,
        code: "CHAT_RECIPIENT_VERIFICATION_FAILED"
      });
    }
    const verified = await verification.json().catch(() => ({}));
    if (verified?.verified !== true) {
      throw Object.assign(new Error("チャット通知の確認に失敗しました。"), { status: 403, code: "CHAT_RECIPIENT_VERIFICATION_FAILED" });
    }
    const verifiedRecipientIds = uniqueIds(Array.isArray(verified?.recipientIds) ? verified.recipientIds : []).filter(id => id !== userId);
    const recipientIds = verifiedRecipientIds.filter(id => requestedRecipientIds.includes(id));
    const message = String(verified.message || "新しいメッセージが届きました").trim().slice(0, 160) || "新しいメッセージが届きました";
    const tag = "kuro-message-" + messageId;
    const url = conversationType === "group"
      ? "/?group=" + encodeURIComponent(conversationId)
      : "/?chat=" + encodeURIComponent(conversationId);
    return { recipientIds, title: conversationType === "group" ? "KURO SNS グループ" : "KURO SNS", message, tag, url, suppressWhenActive: false, badgeEventId: "sns-message:" + messageId };
  }
  if (event.type === "call_invite" || event.type === "call_clear") {
    const callId = String(event.callId || "");
    const conversationId = String(event.conversationId || "");
    const conversationType = String(event.conversationType || "");
    if (!UUID_RE.test(callId) || !UUID_RE.test(conversationId) || !["dm", "group"].includes(conversationType) || String(event.senderId || "") !== userId) {
      throw Object.assign(new Error("通話通知の情報が正しくありません。"), { status: 400, code: "INVALID_CALL_EVENT" });
    }
    const verification = await fetch("https://api.kurosns.cc.cd/api/internal/push-targets", {
      method: "POST",
      headers: { "authorization": authorization, "content-type": "application/json", "accept": "application/json" },
      body: JSON.stringify({ callId, conversationId, conversationType })
    });
    if (!verification.ok) {
      throw Object.assign(new Error("通話相手の参加状態を確認できません。"), { status: verification.status === 401 ? 401 : verification.status === 403 ? 403 : 503, code: "CALL_RECIPIENT_VERIFICATION_FAILED" });
    }
    const verified = await verification.json().catch(() => ({}));
    const verifiedRecipientIds = uniqueIds(Array.isArray(verified?.recipientIds) ? verified.recipientIds : []).filter(id => id !== userId);
    const requestedRecipientIds = Array.isArray(event.allowedRecipientIds)
      ? uniqueIds(event.allowedRecipientIds)
      : verifiedRecipientIds;
    const recipientIds = verifiedRecipientIds.filter(id => requestedRecipientIds.includes(id));
    if (verified?.verified !== true) {
      throw Object.assign(new Error("通話相手の確認に失敗しました。"), { status: 403, code: "CALL_RECIPIENT_VERIFICATION_FAILED" });
    }
    const fromName = String(event.fromName || "KURO SNSユーザー").trim().slice(0, 60) || "KURO SNSユーザー";
    const fromAvatar = String(event.fromAvatar || "").trim().slice(0, 2048);
    const fromAgoraUid = Number(event.fromAgoraUid) || 0;
    const tag = "kuro-call-" + callId;
    const params = new URLSearchParams({ call: callId, conversationType, conversationId, fromName, mode: event.mode === "video" ? "video" : "audio" });
    if (fromAvatar) params.set("fromAvatar", fromAvatar);
    if (Number.isSafeInteger(fromAgoraUid) && fromAgoraUid > 0) params.set("fromAgoraUid", String(fromAgoraUid));
    if (event.type === "call_clear") {
      return { recipientIds, title: "KURO", message: "", tag: "kuro-call-clear-" + callId, closeTag: tag, url: "/" };
    }
    return {
      recipientIds,
      title: fromName + "さんから着信",
      message: event.mode === "video" ? "ビデオ通話の着信があります" : "音声通話の着信があります",
      tag,
      url: "/?" + params.toString()
    };
  }

  const groupMessageId = String(event.groupMessageId || "");
  if (groupMessageId) {
    if (!UUID_RE.test(groupMessageId)) throw Object.assign(new Error("グループメッセージIDが正しくありません。"), { status: 400, code: "INVALID_EVENT" });
    const { data: message, error } = await admin.from("group_chat_messages").select("id,group_id,sender_id,content").eq("id", groupMessageId).maybeSingle();
    if (error) throw error;
    if (!message || String(message.sender_id) !== userId) throw Object.assign(new Error("自分が送信したグループメッセージを確認できません。"), { status: 403, code: "GROUP_MESSAGE_FORBIDDEN" });
    const { data: members, error: memberError } = await admin.from("group_chat_members").select("user_id").eq("group_id", message.group_id).limit(200);
    if (memberError) throw memberError;
    const memberIds = uniqueIds((members || []).map((row: any) => row.user_id));
    if (!memberIds.includes(userId)) throw Object.assign(new Error("グループへの参加を確認できません。"), { status: 403, code: "GROUP_MEMBERSHIP_REQUIRED" });
    return { recipientIds: memberIds.filter(id => id !== userId), title: await groupName(admin, String(message.group_id)), message: String(message.content || "新しいグループメッセージが届いたよ").slice(0, 160), tag: "kuro-group-" + String(message.group_id), url: "/?group=" + encodeURIComponent(String(message.group_id)), badgeEventId: "group-message:" + groupMessageId };
  }

  const messageId = String(event.messageId || "");
  if (messageId) {
    if (!UUID_RE.test(messageId)) throw Object.assign(new Error("メッセージIDが正しくありません。"), { status: 400, code: "INVALID_MESSAGE_ID" });
    const { data: dmMessage, error: dmError } = await admin.from("chat_messages").select("id,conversation_id,sender_id,content").eq("id", messageId).maybeSingle();
    if (dmError) throw dmError;
    if (dmMessage) {
      if (String(dmMessage.sender_id) !== userId) throw Object.assign(new Error("自分が送信したメッセージを確認できません。"), { status: 403, code: "MESSAGE_FORBIDDEN" });
      const { data: conversation, error } = await admin.from("chat_conversations").select("user_a,user_b").eq("id", dmMessage.conversation_id).maybeSingle();
      if (error) throw error;
      if (!conversation || ![conversation.user_a, conversation.user_b].includes(userId)) throw Object.assign(new Error("チャットへの参加を確認できません。"), { status: 403, code: "CONVERSATION_FORBIDDEN" });
      const recipientId = String(conversation.user_a === userId ? conversation.user_b : conversation.user_a);
      return { recipientIds: [recipientId], title: "KURO", message: String(dmMessage.content || "新しいメッセージが届いたよ").slice(0, 160), tag: "kuro-message-" + String(dmMessage.conversation_id), url: "/?chat=" + encodeURIComponent(String(dmMessage.conversation_id)), badgeEventId: "chat-message:" + messageId };
    }
    const { data: groupMessage, error: groupError } = await admin.from("group_chat_messages").select("id,group_id,sender_id,content").eq("id", messageId).maybeSingle();
    if (groupError) throw groupError;
    if (!groupMessage || String(groupMessage.sender_id) !== userId) throw Object.assign(new Error("自分が送信したメッセージを確認できません。"), { status: 403, code: "MESSAGE_FORBIDDEN" });
    const { data: members, error: memberError } = await admin.from("group_chat_members").select("user_id").eq("group_id", groupMessage.group_id).limit(200);
    if (memberError) throw memberError;
    const memberIds = uniqueIds((members || []).map((row: any) => row.user_id));
    if (!memberIds.includes(userId)) throw Object.assign(new Error("グループへの参加を確認できません。"), { status: 403, code: "GROUP_MEMBERSHIP_REQUIRED" });
    return { recipientIds: memberIds.filter(id => id !== userId), title: await groupName(admin, String(groupMessage.group_id)), message: String(groupMessage.content || "新しいグループメッセージが届いたよ").slice(0, 160), tag: "kuro-group-" + String(groupMessage.group_id), url: "/?group=" + encodeURIComponent(String(groupMessage.group_id)), badgeEventId: "chat-message:" + messageId };
  }

  const replyId = String(event.replyId || "");
  if (replyId) {
    if (!UUID_RE.test(replyId)) throw Object.assign(new Error("返信IDが正しくありません。"), { status: 400 });
    const { data: postReply, error } = await admin.from("post_replies").select("id,post_id,user_id,content").eq("id", replyId).maybeSingle();
    if (error) throw error;
    if (!postReply || String(postReply.user_id) !== userId) throw Object.assign(new Error("自分が送信した返信を確認できません。"), { status: 403 });
    const { data: post, error: postError } = await admin.from("posts").select("user_id").eq("id", postReply.post_id).maybeSingle();
    if (postError) throw postError;
    const recipientId = String(post?.user_id || "");
    if (!UUID_RE.test(recipientId) || recipientId === userId) return { recipientIds: [], title: "KURO", message: "新しい返信があります", tag: "kuro-reply-" + String(postReply.post_id) };
    return { recipientIds: [recipientId], title: "KURO", message: ("あなたの投稿に返信しました: " + String(postReply.content || "返信が届きました")).slice(0, 160), tag: "kuro-reply-" + String(postReply.post_id), url: "/?post=" + encodeURIComponent(String(postReply.post_id)), badgeEventId: "post-reply:" + replyId };
  }

  const notificationId = String(event.notificationId || "");
  if (notificationId) {
    if (!UUID_RE.test(notificationId)) throw Object.assign(new Error("通知IDが正しくありません。"), { status: 400 });
    const { data: notification, error } = await admin.from("notifications").select("id,recipient_id,actor_id,type,group_id,message_id,notification_details").eq("id", notificationId).maybeSingle();
    if (error) throw error;
    if (!notification || String(notification.actor_id) !== userId) throw Object.assign(new Error("通知の送信元を確認できません。"), { status: 403 });
    const recipientId = String(notification.recipient_id || "");
    if (!UUID_RE.test(recipientId) || recipientId === userId) return { recipientIds: [], title: "KURO", message: "新しい通知があります", tag: "kuro-notification-" + notificationId };
    const labels: Record<string, string> = { mention: "あなたがメンションされました", community_mention: "コミュニティでメンションされました", community_message: "コミュニティに新しいメッセージがあります", community_reply: "コミュニティに新しい返信があります", community_invite: "コミュニティへの招待が届きました", group_invite: "グループチャットへの招待が届きました", invite: "招待が届きました", system: "KUROからお知らせがあります", announcement: "新しいお知らせがあります", reply: "あなたの投稿に返信がありました", like: "あなたの投稿にいいねしました", follow: "あなたをフォローしました", follow_back: "フォローがありました", message: "新しいメッセージが届きました" };
    const details = notification.notification_details && typeof notification.notification_details === "object" ? notification.notification_details : {};
    const title = notification.group_id ? await groupName(admin, String(notification.group_id)) : "KURO";
    const message = String(details.message || labels[String(notification.type || "").toLowerCase()] || "新しい通知が届きました").slice(0, 160);
    return { recipientIds: [recipientId], title, message, tag: "kuro-notification-" + notificationId, url: "/?notification=" + encodeURIComponent(notificationId), badgeEventId: "notification:" + notificationId };
  }

  const groupMentionMessageId = String(event.groupMentionMessageId || "");
  if (groupMentionMessageId) {
    if (!UUID_RE.test(groupMentionMessageId)) throw Object.assign(new Error("メッセージIDが正しくありません。"), { status: 400 });
    const { data: message, error } = await admin.from("group_chat_messages").select("id,group_id,sender_id,content").eq("id", groupMentionMessageId).maybeSingle();
    if (error) throw error;
    if (!message || String(message.sender_id) !== userId) throw Object.assign(new Error("メンション元のメッセージを確認できません。"), { status: 403 });
    const { data: mentions, error: mentionError } = await admin.from("group_chat_mentions").select("mentioned_user_id").eq("message_id", groupMentionMessageId).eq("group_id", message.group_id).limit(200);
    if (mentionError) throw mentionError;
    const { data: members, error: memberError } = await admin.from("group_chat_members").select("user_id").eq("group_id", message.group_id).limit(200);
    if (memberError) throw memberError;
    const memberIds = new Set(uniqueIds((members || []).map((row: any) => row.user_id)));
    const recipientIds = uniqueIds((mentions || []).map((row: any) => row.mentioned_user_id)).filter(id => id !== userId && memberIds.has(id));
    return { recipientIds, title: await groupName(admin, String(message.group_id)), message: ("あなたがメンションされました: " + String(message.content || "メッセージでメンションされました")).slice(0, 160), tag: "kuro-group-mention-" + groupMentionMessageId, url: "/?group=" + encodeURIComponent(String(message.group_id)), badgeEventId: "group-mention:" + groupMentionMessageId };
  }

  const targetId = String(event.targetUserId || "");
  const eventType = event.type === "like" ? "like" : event.type === "follow" ? "follow" : "";
  if (!UUID_RE.test(targetId) || targetId === userId || !eventType) throw Object.assign(new Error("通知イベントの対象が正しくありません。"), { status: 400 });
  if (eventType === "follow") {
    const { data, error } = await admin.from("follows").select("follower_id").eq("follower_id", userId).eq("following_id", targetId).maybeSingle();
    if (error) throw error;
    if (!data) throw Object.assign(new Error("フォロー操作を確認できません。"), { status: 403 });
    return { recipientIds: [targetId], title: "KURO", message: "あなたをフォローしました", tag: "kuro-follow-" + userId, badgeEventId: "follow:" + userId + ":" + targetId + ":" + Math.floor(Date.now() / 1000) };
  }
  const postId = String(event.postId || "");
  if (!UUID_RE.test(postId)) throw Object.assign(new Error("投稿IDが正しくありません。"), { status: 400 });
  const { data: post, error: postError } = await admin.from("posts").select("user_id").eq("id", postId).maybeSingle();
  if (postError) throw postError;
  if (!post || String(post.user_id) !== targetId) throw Object.assign(new Error("投稿の通知先を確認できません。"), { status: 403 });
  const { data: like, error: likeError } = await admin.from("post_likes").select("post_id").eq("post_id", postId).eq("user_id", userId).maybeSingle();
  if (likeError) throw likeError;
  if (!like) throw Object.assign(new Error("いいね操作を確認できません。"), { status: 403 });
  return { recipientIds: [targetId], title: "KURO", message: "あなたの投稿にいいねしました", tag: "kuro-like-" + userId, badgeEventId: "like:" + userId + ":" + postId + ":" + Math.floor(Date.now() / 1000) };
}
async function mapWithConcurrency(items: any[], concurrency: number, mapper: (item: any, index: number) => Promise<any>) {
  const output = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      output[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return output;
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply({ error: "Origin not allowed" }, 403, origin);
  if (req.method === "GET") {
    const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
    if (!publicKey) return reply({ error: "Push configuration missing", missing: ["VAPID_PUBLIC_KEY"] }, 503, origin);
    return reply({ publicKey }, 200, origin);
  }
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405, origin);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const pub = Deno.env.get("VAPID_PUBLIC_KEY");
  const priv = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  const missing = [
    !url && "SUPABASE_URL",
    !anon && "SUPABASE_ANON_KEY",
    !service && "SUPABASE_SERVICE_ROLE_KEY",
    !pub && "VAPID_PUBLIC_KEY",
    !priv && "VAPID_PRIVATE_KEY",
    !subject && "VAPID_SUBJECT"
  ].filter(Boolean);
  if (missing.length) return reply({ error: "Push configuration missing", missing }, 503, origin);

  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "";
    if (!token) return reply({ error: "Missing authorization" }, 401, origin);
    const userClient = createClient(url!, anon!, { auth: { autoRefreshToken: false, persistSession: false }, global: { headers: { Authorization: authorization } } });
    const { data: { user }, error: authError } = await userClient.auth.getUser(token);
    if (authError || !user || user.is_anonymous) return reply({ error: "Unauthorized" }, 401, origin);

    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > 32768) return reply({ error: "Request body is too large" }, 413, origin);
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reply({ error: "Invalid JSON body" }, 400, origin);
      body = parsed as Record<string, unknown>;
    } catch {
      return reply({ error: "Invalid JSON body" }, 400, origin);
    }
    if (body.type === "test" && (typeof body.publicKey !== "string" || body.publicKey !== pub)) {
      return reply({ error: "VAPID public key mismatch", publicKeyMatches: false }, 409, origin);
    }

    const admin = createClient(url!, service!, { auth: { autoRefreshToken: false, persistSession: false } });
    const signedTimestamp = req.headers.get("x-kuro-sns-push-timestamp") || "";
    const signedSignature = req.headers.get("x-kuro-sns-push-signature") || "";
    const signedCall = Boolean(signedTimestamp || signedSignature);
    const resolved = signedCall
      ? await verifySnsSignedCall(admin, user.id, body, rawBody, signedTimestamp, signedSignature)
      : await resolveEvent(admin, user.id, body, authorization);
    const recipientIds = uniqueIds(resolved.recipientIds).filter(id => body.type === "test" ? id === user.id : id !== user.id);
    if (!recipientIds.length) {
      return reply({ sent: 0, registered: 0, skipped: "No push subscription for recipient", source: "supabase" }, 200, origin);
    }
    const { data: subscriptions, error: subscriptionError } = await admin
      .from("push_subscriptions")
      .select("id,user_id,subscription")
      .in("user_id", recipientIds)
      .limit(500);
    if (subscriptionError) throw subscriptionError;
    const validSubscriptions = (subscriptions || []).filter((row: any) =>
      row && typeof row.id === "string" && UUID_RE.test(row.id) &&
      recipientIds.includes(String(row.user_id)) &&
      row.subscription && typeof row.subscription === "object" &&
      typeof row.subscription.endpoint === "string"
    );
    if (!validSubscriptions.length) {
      return reply({
        sent: 0,
        registered: 0,
        skipped: "No push subscription for recipient",
        source: "supabase",
        hint: "通知を利用する端末で「スマホ通知をオンにする」を実行してください。"
      }, 200, origin);
    }

    webpush.setVapidDetails(subject!, pub!, priv!);
    const tag = String(resolved.tag || "kuro-notification").slice(0, 120);
    const results = await mapWithConcurrency(validSubscriptions, 6, async (row: any) => {
      try {
        await webpush.sendNotification(
          row.subscription as any,
          JSON.stringify({
            title: String(resolved.title || "KURO").slice(0, 80),
            body: String(resolved.message || "").slice(0, 160),
            url: String(resolved.url || "/").slice(0, 1200),
            tag,
            ...(resolved.badgeEventId ? { badgeEventId: String(resolved.badgeEventId).slice(0, 200) } : {}),
            suppressWhenActive: resolved.suppressWhenActive === false ? false : true,
            ...(resolved.closeTag ? { closeTag: String(resolved.closeTag).slice(0, 120) } : {})
          })
        );
        return { id: String(row.id), user_id: String(row.user_id), ok: true, stale: false, statusCode: 0 };
      } catch (error) {
        const code = Number((error as { statusCode?: number })?.statusCode) || 0;
        return { id: String(row.id), user_id: String(row.user_id), ok: false, stale: code === 404 || code === 410, statusCode: code };
      }
    });
    const stale = results.filter(row => !row.ok && row.stale);
    let pruned = 0;
    if (stale.length) {
      const { data: deleted, error: deleteError } = await admin
        .from("push_subscriptions")
        .delete()
        .in("id", stale.map(row => row.id))
        .in("user_id", recipientIds)
        .select("id");
      if (deleteError) {
        console.warn("Stale Supabase push subscriptions could not be removed", deleteError.message);
      } else {
        pruned = (deleted || []).length;
      }
    }
    const sent = results.filter(row => row.ok).length;
    const failures = results.filter(row => !row.ok).map(row => ({ statusCode: row.statusCode || null, message: row.statusCode ? "HTTP " + row.statusCode : "Push送信に失敗しました" }));
    return reply({ sent, registered: results.length, failures, pruned, source: "supabase", ok: sent > 0 }, sent === 0 && results.length > 0 ? 502 : 200, origin);
  } catch (error) {
    console.error("send-chat-push error", error);
    return reply({
      error: "Push notification processing failed",
      detail: String((error as Error)?.message || error).slice(0, 200)
    }, 500, origin);
  }
});
