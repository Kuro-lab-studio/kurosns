import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  Deno.env.get("SUPABASE_SECRET_KEY") ||
  "";
const VAPID_PUBLIC_KEY =
  Deno.env.get("VAPID_PUBLIC_KEY") ||
  "BN3fQ4-nQyE5a60n8UY0VWvk-mjtyOnMcfq7UvT5sXSIZPuwzQi7D01Dit-EJiZeRx1Tb5k73P4a2Dad_MtaElw";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@kurosns.cc.cd";
const WORKER_TARGETS = "https://api.kurosns.cc.cd/api/internal/push-targets";
const ALLOWED_ORIGINS = new Set([
  "https://kurosns.cc.cd",
  "https://www.kurosns.cc.cd",
  "https://kuro2.cc.cd"
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type JsonRecord = Record<string, unknown>;

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin && ALLOWED_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, accept, x-supabase-api-version, accept-profile, content-profile, range",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function respond(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function uniqueIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || "")).filter((id) => UUID_RE.test(id)))];
}

function filteredRecipients(verified: JsonRecord, event: JsonRecord): string[] {
  const verifiedIds = uniqueIds(verified.recipientIds);
  if (!Array.isArray(event.allowedRecipientIds)) return verifiedIds;
  const allowed = new Set(uniqueIds(event.allowedRecipientIds));
  return verifiedIds.filter((id) => allowed.has(id));
}

function queryUrl(path: string): string {
  return path;
}

async function verifyWorkerTarget(
  authorization: string,
  data: JsonRecord,
  origin: string | null
): Promise<JsonRecord> {
  const headers = new Headers({
    "Authorization": authorization,
    "Content-Type": "application/json",
    "Accept": "application/json",
    "Origin": origin && ALLOWED_ORIGINS.has(origin) ? origin : "https://kurosns.cc.cd"
  });
  const response = await fetch(WORKER_TARGETS, {
    method: "POST",
    headers,
    body: JSON.stringify(data),
    cache: "no-store",
    signal: AbortSignal.timeout(12000)
  });
  const raw = await response.text();
  let payload: JsonRecord = {};
  try {
    payload = raw ? JSON.parse(raw) as JsonRecord : {};
  } catch {
    payload = { error: "通知先確認サービスから不正な応答が返されました。" };
  }
  if (!response.ok || payload.verified !== true) {
    const error = new Error(String(payload.message || payload.error || "通知の対象を確認できませんでした。"));
    (error as Error & { status?: number }).status = response.status || 403;
    throw error;
  }
  return payload;
}

function parseNotificationPayload(value: unknown): JsonRecord {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as JsonRecord;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function safeNotificationUrl(details: JsonRecord): string {
  const postId = String(details.postId || details.replyPostId || details.quotedPostId || "");
  if (UUID_RE.test(postId)) return "/?post=" + encodeURIComponent(postId);
  const storyId = String(details.storyId || "");
  if (UUID_RE.test(storyId)) return "/?story=" + encodeURIComponent(storyId);
  const conversationId = String(details.conversationId || details.conversation_id || "");
  if (UUID_RE.test(conversationId)) {
    return (details.group === true ? "/?group=" : "/?chat=") + encodeURIComponent(conversationId);
  }
  return "/";
}

async function resolvePushEvent(
  authorization: string,
  event: JsonRecord,
  origin: string | null,
  userId: string
): Promise<{ recipientIds: string[]; payload: JsonRecord; suppressWhenActive?: boolean }> {
  const type = String(event.type || "");

  if (type === "test") {
    return {
      recipientIds: [userId],
      payload: {
        title: "KURO SNS",
        body: "KUROのプッシュ通知テストです",
        tag: "kuro-push-test-" + Date.now(),
        url: "/",
        suppressWhenActive: false
      },
      suppressWhenActive: false
    };
  }

  if (type === "like") {
    const postId = String(event.postId || "");
    const targetUserId = String(event.targetUserId || "");
    if (!UUID_RE.test(postId) || !UUID_RE.test(targetUserId) || targetUserId === userId) {
      throw new Error("いいね通知の対象が正しくありません。");
    }
    const verified = await verifyWorkerTarget(authorization, { postId, targetUserId }, origin);
    return {
      recipientIds: uniqueIds(verified.recipientIds),
      payload: {
        title: "KURO SNS",
        body: "あなたの投稿にいいねしました",
        tag: "kuro-like-" + userId,
        url: "/?post=" + encodeURIComponent(postId),
        badgeEventId: "like:" + userId + ":" + postId + ":" + Math.floor(Date.now() / 1000)
      }
    };
  }

  if (type === "follow") {
    const targetUserId = String(event.targetUserId || "");
    if (!UUID_RE.test(targetUserId) || targetUserId === userId) {
      throw new Error("フォロー通知の対象が正しくありません。");
    }
    const verified = await verifyWorkerTarget(authorization, { followTargetId: targetUserId }, origin);
    return {
      recipientIds: uniqueIds(verified.recipientIds),
      payload: {
        title: "KURO SNS",
        body: "あなたをフォローしました",
        tag: "kuro-follow-" + userId,
        url: "/",
        badgeEventId: "follow:" + userId + ":" + targetUserId + ":" + Math.floor(Date.now() / 1000)
      }
    };
  }

  if (type === "sns_message") {
    const conversationId = String(event.conversationId || "");
    const conversationType = String(event.conversationType || "");
    const messageId = String(event.messageId || "");
    if (!UUID_RE.test(conversationId) || !UUID_RE.test(messageId) || !["dm", "group"].includes(conversationType)) {
      throw new Error("チャット通知の情報が正しくありません。");
    }
    const verified = await verifyWorkerTarget(authorization, { conversationId, conversationType, messageId }, origin);
    const recipients = filteredRecipients(verified, event);
    return {
      recipientIds: recipients,
      payload: {
        title: conversationType === "group" ? "KURO SNS グループ" : "KURO SNS",
        body: "新しいメッセージが届きました",
        tag: "kuro-message-" + messageId,
        url: (conversationType === "group" ? "/?group=" : "/?chat=") + encodeURIComponent(conversationId),
        badgeEventId: "sns-message:" + messageId
      }
    };
  }

  if (type === "worker_notification") {
    const notificationId = String(event.notificationId || "");
    const targetUserId = String(event.targetUserId || "");
    if (!UUID_RE.test(notificationId) || !UUID_RE.test(targetUserId) || targetUserId === userId) {
      throw new Error("通知情報が正しくありません。");
    }
    const verified = await verifyWorkerTarget(authorization, { notificationId, targetUserId }, origin);
    const recipients = filteredRecipients(verified, event);
    const details = parseNotificationPayload(verified.payload);
    return {
      recipientIds: recipients,
      payload: {
        title: "KURO SNS",
        body: String(verified.message || "新しい通知が届きました").slice(0, 180),
        tag: "kuro-notification-" + notificationId,
        url: safeNotificationUrl(details),
        notificationId,
        badgeEventId: "notification:" + notificationId
      }
    };
  }

  if (type === "call_invite" || type === "call_clear") {
    const callId = String(event.callId || "");
    const conversationId = String(event.conversationId || "");
    const conversationType = String(event.conversationType || "");
    if (!UUID_RE.test(callId) || !UUID_RE.test(conversationId) || !["dm", "group"].includes(conversationType)) {
      throw new Error("通話通知の情報が正しくありません。");
    }
    const verified = await verifyWorkerTarget(authorization, {
      callId,
      conversationId,
      conversationType,
      requireCaller: type === "call_invite",
      allowNonCallerClear: type === "call_clear"
    }, origin);
    const recipients = filteredRecipients(verified, event);
    if (type === "call_clear") {
      return {
        recipientIds: recipients,
        payload: {
          title: "KURO SNS",
          body: "",
          tag: "kuro-call-clear-" + callId,
          closeTag: "kuro-call-" + callId,
          url: "/"
        }
      };
    }
    const fromName = String(event.fromName || "KURO SNSユーザー").slice(0, 60);
    const mode = event.mode === "video" ? "video" : "audio";
    const params = new URLSearchParams({
      call: callId,
      conversationId,
      conversationType,
      fromName,
      mode
    });
    const fromAvatar = String(event.fromAvatar || "").slice(0, 2048);
    const fromAgoraUid = Number(event.fromAgoraUid) || 0;
    if (fromAvatar) params.set("fromAvatar", fromAvatar);
    if (Number.isSafeInteger(fromAgoraUid) && fromAgoraUid > 0) params.set("fromAgoraUid", String(fromAgoraUid));
    return {
      recipientIds: recipients,
      payload: {
        title: fromName + "さんから着信",
        body: mode === "video" ? "ビデオ通話の着信があります" : "音声通話の着信があります",
        tag: "kuro-call-" + callId,
        url: "/?" + params.toString(),
        requireInteraction: true
      }
    };
  }

  // Older clients can retry after the Worker already committed and delivered the event.
  // Treat those identifiers as already handled to avoid a second send or any legacy-table lookup.
  if (
    event.notificationId || event.messageId || event.groupMessageId ||
    event.groupMentionMessageId || event.replyId
  ) {
    return { recipientIds: [], payload: {} };
  }

  throw new Error("対応していない通知イベントです。");
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin");
  if (request.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return respond({ error: "Origin not allowed" }, 403, origin);
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405, origin);
  }

  if (request.method === "GET") {
    if (!VAPID_PUBLIC_KEY) return respond({ error: "Push is not configured" }, 503, origin);
    return respond({ publicKey: VAPID_PUBLIC_KEY }, 200, origin);
  }

  const authorization = request.headers.get("Authorization") || "";
  const tokenMatch = authorization.match(/^Bearer\s+(\S+)$/i);
  if (!tokenMatch) return respond({ error: "Missing authorization" }, 401, origin);
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return respond({ error: "Push service is not configured" }, 503, origin);
  }
  if (!VAPID_PRIVATE_KEY || !VAPID_PUBLIC_KEY || !VAPID_SUBJECT) {
    return respond({ error: "Push VAPID configuration is missing" }, 503, origin);
  }

  let event: JsonRecord;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 32768) {
      return respond({ error: "Request body is too large" }, 413, origin);
    }
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return respond({ error: "Invalid JSON body" }, 400, origin);
    }
    event = parsed as JsonRecord;
  } catch {
    return respond({ error: "Invalid JSON body" }, 400, origin);
  }

  try {
    const publicClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    });
    const { data: authData, error: authError } = await publicClient.auth.getUser(tokenMatch[1]);
    if (authError || !authData?.user?.id || !UUID_RE.test(authData.user.id)) {
      return respond({ error: "ログイン状態を確認できません。再ログインしてください。" }, 401, origin);
    }
    const userId = String(authData.user.id);
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    });

    const resolved = await resolvePushEvent(authorization, event, origin, userId);
    const recipientIds = [...new Set(resolved.recipientIds.filter((id) => UUID_RE.test(id)))];
    if (!recipientIds.length) {
      return respond({ ok: false, sent: 0, registered: 0, skipped: "no_authorized_recipients" }, 200, origin);
    }

    const { data: subscriptions, error: subscriptionError } = await admin
      .from("push_subscriptions")
      .select("id,user_id,endpoint,subscription")
      .in("user_id", recipientIds)
      .limit(1000);
    if (subscriptionError) throw subscriptionError;
    if (!subscriptions?.length) {
      return respond({ ok: false, sent: 0, registered: 0, skipped: "no_subscription" }, 200, origin);
    }

    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    const results = await Promise.all(subscriptions.map(async (row: JsonRecord) => {
      const stored = row.subscription;
      const subscription = typeof stored === "string" ? parseNotificationPayload(stored) : stored;
      if (!subscription || typeof subscription !== "object" || Array.isArray(subscription)) {
        return { id: String(row.id), ok: false, stale: false, error: "invalid_subscription" };
      }
      try {
        await webpush.sendNotification(
          subscription,
          JSON.stringify(resolved.payload),
          { TTL: resolved.payload.requireInteraction === true ? 60 : 86400 }
        );
        return { id: String(row.id), ok: true, stale: false };
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number })?.statusCode || 0);
        return {
          id: String(row.id),
          ok: false,
          stale: statusCode === 404 || statusCode === 410,
          error: String((error as Error)?.message || error).slice(0, 120)
        };
      }
    }));

    const staleIds = results.filter((result) => result.stale).map((result) => result.id);
    if (staleIds.length) {
      const { error: cleanupError } = await admin.from("push_subscriptions").delete().in("id", staleIds);
      if (cleanupError) console.warn("stale push subscription cleanup failed", cleanupError.message);
    }
    const sent = results.filter((result) => result.ok).length;
    const failed = results.filter((result) => !result.ok && !result.stale).length;
    return respond({
      ok: sent > 0,
      sent,
      registered: subscriptions.length,
      failed,
      pruned: staleIds.length,
      skipped: sent === 0 ? "no_delivery" : null
    }, 200, origin);
  } catch (error) {
    const status = Number((error as { status?: number })?.status || 0);
    const responseStatus = status >= 400 && status < 500 ? status : 502;
    console.error("send-chat-push failed", error);
    return respond({
      error: String((error as Error)?.message || error || "Push delivery failed").slice(0, 220)
    }, responseStatus, origin);
  }
});
