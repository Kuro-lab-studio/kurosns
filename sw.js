const KURO_PUSH_SW_VERSION = "kuro-push-v1";

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { body: event.data ? event.data.text() : "新しい通知があります" };
  }

  if (payload.closeTag) {
    event.waitUntil(
      self.registration.getNotifications({ tag: String(payload.closeTag) })
        .then(notifications => notifications.forEach(notification => notification.close()))
    );
    return;
  }

  event.waitUntil((async () => {
    if (payload.suppressWhenActive !== false) {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Suppress only while a KURO SNS window is actually focused by the user.
      const activeClient = windows.some(client => client.visibilityState === "visible" && client.focused === true);
      if (activeClient) return;
    }

    const title = String(payload.title || "KURO SNS").slice(0, 80);
    const options = {
      body: String(payload.body || "新しい通知が届きました").slice(0, 180),
      icon: "/push-icon.svg",
      badge: "/push-icon.svg",
      tag: String(payload.tag || "kuro-sns-notification").slice(0, 120),
      renotify: String(payload.tag || "").startsWith("kuro-call-"),
      requireInteraction: payload.requireInteraction === true,
      data: { url: String(payload.url || new URL("/", self.location.origin).href) }
    };
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const fallback = new URL("/", self.location.origin);
    let target = fallback;
    try {
      const requested = new URL(event.notification.data?.url || fallback.href, self.location.origin);
      if (requested.origin === self.location.origin) target = requested;
    } catch (_) {}

    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appWindow = windows.find(client => {
      try { return new URL(client.url).origin === self.location.origin && "focus" in client; }
      catch (_) { return false; }
    });
    if (appWindow) {
      await appWindow.focus();
      if ("navigate" in appWindow && appWindow.url !== target.href) await appWindow.navigate(target.href);
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(target.href);
  })());
});
