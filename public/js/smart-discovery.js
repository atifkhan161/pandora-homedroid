// Pure, DOM-free helpers for Smarter Discovery & Filtering:
// watch region normalization, Power Discover filter sanitization,
// "Surprise Me" random picker, and Watchlist Release Calendar builder.

export const DEFAULT_WATCH_REGION = "US";

export const WATCH_REGION_OPTIONS = Object.freeze([
  { code: "US", label: "United States (US)" },
  { code: "IN", label: "India (IN)" },
  { code: "GB", label: "United Kingdom (GB)" },
  { code: "CA", label: "Canada (CA)" },
  { code: "AU", label: "Australia (AU)" },
  { code: "DE", label: "Germany (DE)" },
  { code: "FR", label: "France (FR)" },
  { code: "JP", label: "Japan (JP)" },
]);

export const RUNTIME_OPTIONS = Object.freeze([
  { value: "", label: "Any runtime" },
  { value: "90", label: "≤ 90 min" },
  { value: "120", label: "≤ 120 min" },
  { value: "150", label: "≤ 150 min" },
]);

export const LANGUAGE_OPTIONS = Object.freeze([
  { value: "", label: "Any language" },
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
]);

export const PROVIDER_OPTIONS = Object.freeze([
  { value: "", label: "Any provider" },
  { value: "8", label: "Netflix" },
  { value: "9", label: "Prime Video" },
  { value: "337", label: "Disney+" },
  { value: "350", label: "Apple TV+" },
  { value: "1899", label: "Max" },
  { value: "122", label: "Hotstar" },
]);

export function normalizeWatchRegion(raw) {
  if (typeof raw !== "string") return DEFAULT_WATCH_REGION;
  const upper = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : DEFAULT_WATCH_REGION;
}

function normalizeIdList(value) {
  const parts = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const out = [];
  for (const part of parts) {
    const num =
      typeof part === "number"
        ? part
        : typeof part === "string" && /^\d+$/.test(part.trim())
          ? Number(part.trim())
          : NaN;
    if (!Number.isSafeInteger(num) || num < 1) continue;
    if (!out.includes(num)) out.push(num);
  }
  return out;
}

/**
 * Sanitize Power Discover filters and guarantee `with_genres` and
 * `without_genres` are disjoint.
 */
export function sanitizePowerDiscoverFilters(filters = {}) {
  const input = filters && typeof filters === "object" ? filters : {};
  const out = {};

  const includeIds = normalizeIdList(input.genres ?? input.with_genres);
  const excludeIds = normalizeIdList(input.excludeGenres ?? input.without_genres)
    .filter((id) => !includeIds.includes(id));

  if (includeIds.length > 0) out.with_genres = includeIds.join(",");
  if (excludeIds.length > 0) out.without_genres = excludeIds.join(",");

  const runtimeRaw = input.maxRuntime ?? input["with_runtime.lte"];
  if (runtimeRaw !== undefined && runtimeRaw !== null && String(runtimeRaw).trim() !== "") {
    const rt = Number(String(runtimeRaw).trim());
    if (Number.isInteger(rt) && rt >= 15 && rt <= 600) {
      out["with_runtime.lte"] = String(rt);
    }
  }

  const langRaw = String(input.language ?? input.with_original_language ?? "").trim().toLowerCase();
  if (/^[a-z]{2}$/.test(langRaw)) {
    out.with_original_language = langRaw;
  }

  const providerIds = normalizeIdList(input.watchProvider ?? input.with_watch_providers);
  if (providerIds.length > 0) {
    out.with_watch_providers = providerIds.join(",");
    out.watch_region = normalizeWatchRegion(input.watchRegion ?? input.watch_region);
  }

  return out;
}

function itemKey(item) {
  if (!item || typeof item !== "object") return "";
  return `${item.mediaType === "tv" ? "tv" : "movie"}:${item.id ?? item.title ?? ""}`;
}

/**
 * Pick a random item from `pool`, avoiding `lastKey` whenever pool length >= 2.
 */
export function pickSurpriseItem(pool, { lastKey = null, random = Math.random } = {}) {
  const list = Array.isArray(pool) ? pool.filter((item) => item && typeof item === "object") : [];
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];

  const candidates =
    lastKey !== null && lastKey !== undefined && lastKey !== ""
      ? list.filter((item) => itemKey(item) !== lastKey)
      : list;
  const source = candidates.length > 0 ? candidates : list;
  const r = Number(random());
  const safeR = Number.isFinite(r) ? Math.min(0.9999999, Math.max(0, r)) : 0;
  return source[Math.floor(safeR * source.length)] ?? source[0];
}

/**
 * Group upcoming movie release dates and TV `nextEpisodeToAir` dates
 * chronologically starting from `todayIso` (YYYY-MM-DD).
 */
export function buildReleaseCalendar(detailsList, { todayIso } = {}) {
  const today =
    typeof todayIso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)
      ? todayIso
      : new Date().toISOString().slice(0, 10);

  const byDate = new Map();
  const list = Array.isArray(detailsList) ? detailsList : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const isTv = item.mediaType === "tv";
    let date = null;
    let subtitle = "";
    if (isTv) {
      const nextEp = item.nextEpisodeToAir;
      if (!nextEp || typeof nextEp.airDate !== "string") continue;
      date = nextEp.airDate.trim();
      const s = String(nextEp.seasonNumber ?? 0).padStart(2, "0");
      const e = String(nextEp.episodeNumber ?? 0).padStart(2, "0");
      subtitle = `S${s}E${e}${nextEp.name ? ` · ${nextEp.name}` : ""}`;
    } else {
      const rel = typeof item.releaseDate === "string" ? item.releaseDate.trim() : "";
      if (!rel) continue;
      date = rel;
      subtitle = "Movie release";
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push({
      date,
      mediaType: isTv ? "tv" : "movie",
      id: item.id,
      title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : "Untitled",
      posterPath: item.posterPath ?? null,
      subtitle,
    });
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entries]) => ({
      date,
      entries: entries.sort((a, b) => a.title.localeCompare(b.title)),
    }));
}
