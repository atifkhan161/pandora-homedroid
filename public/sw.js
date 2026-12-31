/* Pandora service worker — hand-written, no Workbox.
 * - versioned precache of the app shell
 * - static assets: cache-first
 * - TMDB images: cache-first with a ~300-entry LRU trim
 * - /api/tmdb/*: network-first (5 s timeout) with cached fallback
 * - /api/qbt/*, /api/settings* and /api/watchlist*: network-only, never cached
 * - navigations: network-first -> cached shell -> offline fallback
 *
 * When adding a new JS module or static shell asset, add it to APP_SHELL and
 * bump VERSION so installed clients refresh their precache.
 */

const VERSION = "pandora-v16";
const SHELL_CACHE = `${VERSION}-shell`;
const TMDB_API_CACHE = `${VERSION}-tmdb-api`;
const IMAGE_CACHE = `${VERSION}-tmdb-images`;
const MAX_IMAGE_ENTRIES = 300;
const TMDB_API_TIMEOUT_MS = 5000;

const APP_SHELL = [
  "/",
  "/offline.html",
  "/manifest.webmanifest",
  "/css/app.css",
  "/css/themes.css",
  "/vendor/basecoat/basecoat.css",
  "/vendor/basecoat/all.min.js",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/js/app.js",
  "/js/router.js",
  "/js/api.js",
  "/js/format.js",
  "/js/icons.js",
  "/js/list.js",
  "/js/detail.js",
  "/js/watchlist.js",
  "/js/ux.js",
  "/js/torrents-meta.js",
  "/js/discovery.js",
  "/js/smart-discovery.js",
  "/js/cast.js",
  "/js/themes.js",
  "/js/components/app-shell.js",
  "/js/components/tab-bar.js",
  "/js/components/app-header.js",
  "/js/components/bottom-sheet.js",
  "/js/components/segmented.js",
  "/js/components/chip-scroller.js",
  "/js/components/poster-card.js",
  "/js/components/poster-grid.js",
  "/js/components/transitions.js",
  "/js/components/haptics.js",
  "/js/components/toast.js",
  "/js/components/skeleton.js",
  "/js/components/empty-state.js",
  "/js/components/torrent-sheet.js",
  "/js/components/torrent-detail-sheet.js",
  "/js/components/bookmark-button.js",
  "/js/pages/browse.js",
  "/js/pages/movies.js",
  "/js/pages/tv.js",
  "/js/pages/search.js",
  "/js/pages/detail-page.js",
  "/js/pages/movie-detail.js",
  "/js/pages/tv-detail.js",
  "/js/pages/person.js",
  "/js/pages/collection.js",
  "/js/pages/calendar.js",
  "/js/pages/watchlist.js",
  "/js/pages/torrents.js",
  "/js/pages/settings.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(APP_SHELL);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, TMDB_API_CACHE, IMAGE_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data === "SKIP_WAITING" || (data && data.type === "SKIP_WAITING")) {
    self.skipWaiting();
  }
});

function isNetworkOnlyPath(pathname) {
  return (
    pathname === "/api/settings" ||
    pathname.startsWith("/api/settings/") ||
    pathname === "/api/qbt" ||
    pathname.startsWith("/api/qbt/") ||
    pathname === "/api/watchlist" ||
    pathname.startsWith("/api/watchlist/")
  );
}

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/css/") ||
    pathname.startsWith("/js/") ||
    pathname.startsWith("/vendor/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/offline.html"
  );
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    return cached ?? Response.error();
  }
}

async function trimImageCache(cache, maxEntries) {
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i += 1) {
    const key = keys[i];
    if (key) await cache.delete(key);
  }
}

async function cacheFirstImage(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === "opaque")) {
      await cache.put(request, response.clone());
      await trimImageCache(cache, MAX_IMAGE_ENTRIES);
    }
    return response;
  } catch {
    return cached ?? Response.error();
  }
}

async function networkFirstApi(request) {
  const cache = await caches.open(TMDB_API_CACHE);
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    TMDB_API_TIMEOUT_MS,
  );
  try {
    const response = await fetch(request, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (response && response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    clearTimeout(timeoutId);
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(
      JSON.stringify({
        error: {
          code: "offline",
          message:
            "You're offline and no cached TMDB response is available for this view.",
        },
      }),
      {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (
      response &&
      response.ok &&
      (response.headers.get("content-type") || "").includes("text/html")
    ) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put("/", response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    const shell =
      (await cache.match("/")) ?? (await cache.match("/index.html"));
    if (shell) return shell;
    const offline = await cache.match("/offline.html");
    if (offline) return offline;
    return new Response("Pandora is offline.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin === self.location.origin) {
    if (isNetworkOnlyPath(url.pathname)) {
      // Network-only: never read from or write to cache.
      return;
    }
    if (url.pathname.startsWith("/api/tmdb/")) {
      event.respondWith(networkFirstApi(request));
      return;
    }
    if (request.mode === "navigate") {
      event.respondWith(handleNavigation(request));
      return;
    }
    if (isStaticAsset(url.pathname)) {
      event.respondWith(cacheFirst(request, SHELL_CACHE));
      return;
    }
    return;
  }

  if (url.hostname === "image.tmdb.org") {
    event.respondWith(cacheFirstImage(request));
  }
});
