// Pure, DOM-free native UX helpers (nav direction, tab re-tap, LRU cache,
// Search URL sync, sheet drag physics, torrent key reconciliation, settings
// dirty state, install banner TTL, and toast queue cap).

export const INSTALL_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const SETTINGS_FIELDS_LIST = Object.freeze([
  "tmdbCredential",
  "qbtUrl",
  "qbtApiKey",
  "qbtUsername",
  "qbtPassword",
]);

const DETAIL_PAGES = new Set(["movie-detail", "tv-detail"]);
const PEER_PAGES = new Set([
  "movies",
  "tv",
  "search",
  "torrents",
  "settings",
  "watchlist",
]);

/**
 * Classify the View Transition direction between two route page keys.
 * Hierarchical list -> detail uses "push", history pop uses "pop",
 * peer tab switches and same-section filter changes use "fade",
 * and replace / initial renders use "none".
 */
export function classifyNavDirection({
  from,
  to,
  historyAction = "push",
  replace = false,
} = {}) {
  if (replace) return "none";
  if (historyAction === "pop") return "pop";
  if (!from) return "none";
  if (DETAIL_PAGES.has(to) && !DETAIL_PAGES.has(from)) return "push";
  if (DETAIL_PAGES.has(from) && PEER_PAGES.has(to)) return "pop";
  if (from === to) return "fade";
  if (PEER_PAGES.has(from) && PEER_PAGES.has(to)) return "fade";
  return "fade";
}

/**
 * Decide what tapping a bottom-tab item should do.
 * - Inactive tab -> "navigate"
 * - Active tab while scrolled -> "scroll-top"
 * - Active tab at top of nested route -> "navigate-root"
 * - Active tab at top of root -> "noop"
 */
export function planTabTap({
  tabId,
  activeTabId,
  currentPath = "/",
  tabRootHref = "/",
  scrollY = 0,
} = {}) {
  if (tabId !== activeTabId) return "navigate";
  if (Number(scrollY) > 0) return "scroll-top";
  const pathOnly = String(currentPath ?? "/").split(/[?#]/)[0];
  const rootOnly = String(tabRootHref ?? "/").split(/[?#]/)[0];
  if (pathOnly !== rootOnly) return "navigate-root";
  return "noop";
}

/**
 * Bounded LRU in-memory cache backed by JS Map insertion order.
 */
export function createBoundedCache(maxEntries = 12) {
  const cap =
    Number.isFinite(Number(maxEntries)) && Number(maxEntries) >= 1
      ? Math.trunc(Number(maxEntries))
      : 12;
  const map = new Map();

  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      while (map.size > cap) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
      return value;
    },
    has(key) {
      return map.has(key);
    },
    delete(key) {
      return map.delete(key);
    },
    clear() {
      map.clear();
    },
    get size() {
      return map.size;
    },
  };
}

/**
 * Parse `?q=&type=` search query string into normalized `{ q, type }`.
 */
export function parseSearchParams(search = "") {
  const params =
    search instanceof URLSearchParams
      ? search
      : new URLSearchParams(String(search ?? ""));
  const q = String(params.get("q") ?? "").trim();
  const rawType = params.get("type");
  const type =
    q && (rawType === "tv" || rawType === "person") ? rawType : "movie";
  return { q, type };
}

/**
 * Serialize `{ q, type }` into a canonical search query string (or "" when empty).
 */
export function serializeSearchParams({ q = "", type = "movie" } = {}) {
  const trimmed = String(q ?? "").trim();
  if (!trimmed) return "";
  const normalizedType =
    type === "tv" || type === "person" ? type : "movie";
  const params = new URLSearchParams();
  params.set("q", trimmed);
  params.set("type", normalizedType);
  return `?${params.toString()}`;
}

/**
 * Compute damped drag position, backdrop opacity, and release outcome for a
 * bottom sheet drag gesture.
 */
export function resolveSheetDrag({
  dy = 0,
  velocityY = 0,
  startSnap = "full",
  height = 700,
  allowHalf = false,
} = {}) {
  const safeHeight =
    Number.isFinite(Number(height)) && Number(height) > 0
      ? Number(height)
      : 700;
  const rawDy = Number.isFinite(Number(dy)) ? Number(dy) : 0;
  const vel = Number.isFinite(Number(velocityY)) ? Number(velocityY) : 0;

  let translateY;
  if (rawDy >= 0) {
    translateY = rawDy;
  } else if (startSnap === "full") {
    translateY = rawDy * 0.25;
  } else {
    translateY = rawDy * 0.5;
  }

  const backdropOpacity = Math.max(
    0,
    Math.min(1, rawDy <= 0 ? 1 : 1 - rawDy / safeHeight),
  );

  const flickClose = vel > 0.65 && rawDy > 32;
  let outcome;
  if (startSnap === "full") {
    const closeDistance = Math.min(140, safeHeight * 0.28);
    if (allowHalf) {
      if (flickClose && rawDy > safeHeight * 0.35) outcome = "close";
      else if (rawDy > closeDistance || flickClose) outcome = "snap-half";
      else outcome = "snap-full";
    } else if (rawDy > closeDistance || flickClose) {
      outcome = "close";
    } else {
      outcome = "snap-full";
    }
  } else if (rawDy > 100 || flickClose) {
    outcome = "close";
  } else if (rawDy < -60 || vel < -0.65) {
    outcome = "snap-full";
  } else {
    outcome = "snap-half";
  }

  return { translateY, backdropOpacity, outcome };
}

/**
 * Compute in-place reconciliation sets between previous torrent hashes and
 * the next array of torrent rows. Preserves unique order from nextRows.
 */
export function reconcileTorrentKeys(prevHashes = [], nextRows = []) {
  const prevList = Array.isArray(prevHashes) ? prevHashes : [];
  const nextList = Array.isArray(nextRows) ? nextRows : [];
  const prevSet = new Set(prevList);
  const order = [];
  const nextSet = new Set();
  const added = [];
  const updated = [];

  for (const row of nextList) {
    const hash = typeof row === "string" ? row : row?.hash;
    if (typeof hash !== "string" || !hash || nextSet.has(hash)) continue;
    nextSet.add(hash);
    order.push(hash);
    if (prevSet.has(hash)) updated.push(hash);
    else added.push(hash);
  }

  const removed = [];
  for (const hash of prevSet) {
    if (!nextSet.has(hash)) removed.push(hash);
  }

  return { order, added, updated, removed };
}

/**
 * True iff any Settings input contains non-whitespace text or any clear flag is set.
 */
export function isSettingsDirty(formValues = {}, clearFlags = {}) {
  const values = formValues && typeof formValues === "object" ? formValues : {};
  const clears = clearFlags && typeof clearFlags === "object" ? clearFlags : {};
  for (const field of SETTINGS_FIELDS_LIST) {
    if (clears[field] === true) return true;
    const raw = values[field];
    if (typeof raw === "string" && raw.trim() !== "") return true;
  }
  return false;
}

/**
 * Decide whether the PWA install banner should be displayed.
 */
export function shouldShowInstallBanner({
  isStandalone = false,
  isDetailRoute = false,
  dismissedAt = null,
  now = Date.now(),
  ttlMs = INSTALL_COOLDOWN_MS,
} = {}) {
  if (isStandalone || isDetailRoute) return false;
  if (dismissedAt === null || dismissedAt === undefined || dismissedAt === "") {
    return true;
  }
  const ts = Number(dismissedAt);
  if (!Number.isFinite(ts) || ts <= 0) return true;
  return Number(now) - ts >= Number(ttlMs);
}

/**
 * Append a toast entry while enforcing a max visible count (evicting oldest first).
 */
export function enqueueToastState(queue = [], nextToast, maxVisible = 2) {
  const cap =
    Number.isFinite(Number(maxVisible)) && Number(maxVisible) >= 1
      ? Math.trunc(Number(maxVisible))
      : 2;
  const current = Array.isArray(queue) ? [...queue, nextToast] : [nextToast];
  const evicted = [];
  while (current.length > cap) {
    evicted.push(current.shift());
  }
  return { queue: current, evicted };
}
