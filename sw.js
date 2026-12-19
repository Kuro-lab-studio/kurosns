const KURO_STATIC_CACHE_PREFIX = "kuro-sns-shell-";
const KURO_STATIC_CACHE_NAME = KURO_STATIC_CACHE_PREFIX + "20261219-localdemooptin1";
const KURO_APP_DOCUMENT_URL = "/";
const KURO_SUPABASE_SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0";
const KURO_APP_SHELL_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/auth/kuro-auth.css?v=20261207shared",
  "/christmas.css?v=20261216-light1",
  "/kuro-sns-config.js?v=20261214-kuro2-same-origin3",
  "/assets/js/kuro-sns-feature-loader.js?v=20261219-callfix1",
  "/assets/js/core.js?v=20261219-localdemooptin1",
  "/assets/js/features/home.js?v=20261219-reports1",
  "/assets/js/features/search.js?v=20261218-ui1",
  "/assets/js/features/posts.js?v=20261219-reports1",
  "/assets/js/features/community.js?v=20261219-reports1",
  "/assets/js/features/settings.js?v=20261219-reports1",
  "/assets/js/features/chat.js?v=20261219-reports1",
  "/assets/js/features/notifications.js?v=20261217-paging4",
  "/assets/js/features/profile.js?v=20261218-ui1",
  "/assets/js/features/calls.js?v=20261219-callfix1",
  "/logo/kurolab_icon_maru_48.png",
  "/logo/kurolab_icon_toumei_160.png",
  "/push-icon.svg"
];
const KURO_STATIC_ASSET_PATHS = new Set(KURO_APP_SHELL_ASSETS
  .map(path => new URL(path, self.location.origin).pathname)
  .filter(path => path !== KURO_APP_DOCUMENT_URL));

async function cachePinnedSupabaseSdk(cache) {
  try {
    const request = new Request(KURO_SUPABASE_SDK_URL, { mode: "no-cors", credentials: "omit" });
    if (await cache.match(request)) return;
    const response = await fetch(request);
    if (response && (response.ok || response.type === "opaque")) {
      await cache.put(request, response.clone());
    }
  } catch (_) {
    // The shell must still install if the optional third-party SDK is unavailable.
  }
}

async function cacheShellAsset(cache, path) {
  try {
    const request = new Request(new URL(path, self.location.origin).href, { credentials: "same-origin" });
    const response = await fetch(request, { cache: "reload" });
    if (response && response.ok && !/no-store/i.test(response.headers.get("Cache-Control") || "")) {
      await cache.put(request, response.clone());
    }
  } catch (_) {
    // A single optional asset must not prevent the application shell from installing.
  }
}

async function respondWithAppShell(request) {
  const cache = await caches.open(KURO_STATIC_CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await cache.put(KURO_APP_DOCUMENT_URL, response.clone());
    }
    return response;
  } catch (_) {
    return (await cache.match(KURO_APP_DOCUMENT_URL)) || Response.error();
  }
}

async function respondWithStaticAsset(request) {
  const cache = await caches.open(KURO_STATIC_CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === "opaque") &&
        !/no-store/i.test(response.headers && response.headers.get("Cache-Control") || "")) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (_) {
    return (await cache.match(request)) || Response.error();
  }
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(KURO_STATIC_CACHE_NAME);
    const appShell = await fetch(KURO_APP_DOCUMENT_URL, { cache: "reload" });
    if (!appShell || !appShell.ok) {
      throw new Error("KURO SNS app shell could not be cached");
    }
    await cache.put(KURO_APP_DOCUMENT_URL, appShell.clone());
    await Promise.all(KURO_APP_SHELL_ASSETS.filter(path => path !== KURO_APP_DOCUMENT_URL)
      .map(path => cacheShellAsset(cache, path)));
    await cachePinnedSupabaseSdk(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith(KURO_STATIC_CACHE_PREFIX) && name !== KURO_STATIC_CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (!request || request.method !== "GET") return;
  const url = new URL(request.url);
  if (request.headers && (request.headers.has("Authorization") || request.headers.has("Range"))) return;

  if (url.origin === self.location.origin &&
      request.mode === "navigate" &&
      (url.pathname === KURO_APP_DOCUMENT_URL || url.pathname === KURO_APP_DOCUMENT_URL + "index.html")) {
    event.respondWith(respondWithAppShell(request));
    return;
  }

  const sameOriginStatic = url.origin === self.location.origin && KURO_STATIC_ASSET_PATHS.has(url.pathname);
  const pinnedSdk = request.url === KURO_SUPABASE_SDK_URL;
  if (!sameOriginStatic && !pinnedSdk) return;
  event.respondWith(respondWithStaticAsset(request));
});

// Registering the root worker is safe without notification permission; it only enables offline shell caching.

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
