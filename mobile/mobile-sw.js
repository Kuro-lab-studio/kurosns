const KURO_STATIC_CACHE_PREFIX = "kuro-sns-mobile-shell-";
const KURO_STATIC_CACHE_NAME = KURO_STATIC_CACHE_PREFIX + "20261222-mobilemenu1";
const KURO_APP_DOCUMENT_URL = "/mobile/";
const KURO_SUPABASE_SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0";
const KURO_APP_SHELL_ASSETS = [
  "/mobile/",
  "/mobile/manifest.webmanifest",
  "/auth/kuro-auth.css?v=20261207shared",
  "/christmas.css?v=20261216-light1",
  "/kuro-sns-config.js?v=20261214-kuro2-same-origin3-mobile",
  "/mobile/assets/js/kuro-sns-feature-loader.js?v=20261222-mobilemenu1",
  "/mobile/assets/js/core.js?v=20261222-realtimeavatarfix1",
  "/mobile/assets/js/features/home.js?v=20261221-guestmode1",
  "/mobile/assets/js/features/search.js?v=20261222-botprofiles1",
  "/mobile/assets/js/features/posts.js?v=20261221-guestmode1",
  "/mobile/assets/js/features/community.js?v=20261222-mobilemenu1",
  "/mobile/assets/js/features/settings.js?v=20261217-paging4",
  "/mobile/assets/js/features/chat.js?v=20261222-mobilemenu1",
  "/mobile/assets/js/features/message-menu-position.js?v=20261222-mobilemenu1",
  "/mobile/assets/js/features/notifications.js?v=20261222-realtimeavatarfix1",
  "/mobile/assets/js/features/profile.js?v=20261222-botprofiles1",
  "/mobile/assets/js/features/calls.js?v=20261219-callflow1",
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

