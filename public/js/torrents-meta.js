// Pure, DOM-free helpers for torrent release metadata parsing, filtering,
// sorting, smart plugin fallback, and direct-add URL validation.

export const QUALITY_FILTERS = Object.freeze([
  { key: "all", label: "All" },
  { key: "4k", label: "4K" },
  { key: "1080p", label: "1080p" },
  { key: "720p", label: "720p" },
]);

export const SIZE_FILTERS = Object.freeze([
  { key: "any", label: "Any size" },
  { key: "2", label: "≤ 2 GB" },
  { key: "5", label: "≤ 5 GB" },
  { key: "10", label: "≤ 10 GB" },
]);

export const SORT_MODES = Object.freeze([
  { key: "seeders", label: "Seeders" },
  { key: "size", label: "Size" },
]);

const GB = 1024 ** 3;

/**
 * Parse resolution (`4k`, `1080p`, `720p`, `other`) and codec (`hevc`, `x264`, `other`)
 * from a torrent filename without mutating input.
 */
export function parseTorrentReleaseMeta(fileName) {
  const s = typeof fileName === "string" ? fileName.toLowerCase() : "";
  let resolution = "other";
  if (/(?:^|[\s._\-\[\(])(2160p|4k|uhd)(?:$|[\s._\-\]\)])/.test(s)) {
    resolution = "4k";
  } else if (/(?:^|[\s._\-\[\(])1080[pi]?(?:$|[\s._\-\]\)])/.test(s)) {
    resolution = "1080p";
  } else if (/(?:^|[\s._\-\[\(])720p(?:$|[\s._\-\]\)])/.test(s)) {
    resolution = "720p";
  }

  let codec = "other";
  if (/(?:^|[\s._\-\[\(])(hevc|x265|h\.?265)(?:$|[\s._\-\]\)])/.test(s)) {
    codec = "hevc";
  } else if (/(?:^|[\s._\-\[\(])(x264|h\.?264|avc)(?:$|[\s._\-\]\)])/.test(s)) {
    codec = "x264";
  }

  return { resolution, codec };
}

/**
 * Filter and sort torrent search result rows client-side.
 */
export function filterAndSortTorrentResults(
  rows = [],
  { quality = "all", maxSizeGb = "any", sortBy = "seeders" } = {},
) {
  const list = Array.isArray(rows) ? rows : [];
  const q = ["4k", "1080p", "720p"].includes(quality) ? quality : "all";
  const maxBytes =
    maxSizeGb !== "any" && Number.isFinite(Number(maxSizeGb)) && Number(maxSizeGb) > 0
      ? Number(maxSizeGb) * GB
      : null;

  const filtered = list.filter((row) => {
    if (!row || typeof row !== "object") return false;
    if (q !== "all") {
      if (parseTorrentReleaseMeta(row.fileName).resolution !== q) return false;
    }
    if (maxBytes !== null) {
      const bytes = Number(row.sizeBytes);
      if (Number.isFinite(bytes) && bytes > maxBytes) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  if (sortBy === "size") {
    sorted.sort((a, b) => {
      const diff = (Number(a?.sizeBytes) || 0) - (Number(b?.sizeBytes) || 0);
      if (diff !== 0) return diff;
      return (Number(b?.seeders) || 0) - (Number(a?.seeders) || 0);
    });
  } else {
    sorted.sort((a, b) => {
      const diff = (Number(b?.seeders) || 0) - (Number(a?.seeders) || 0);
      if (diff !== 0) return diff;
      return (Number(a?.sizeBytes) || 0) - (Number(b?.sizeBytes) || 0);
    });
  }
  return sorted;
}

/**
 * Decide whether a finished search should offer or auto-trigger a single
 * fallback search across all enabled plugins. Never loops.
 */
export function planSearchFallback({
  selectedPlugin = "all",
  resultCount = 0,
  outcome = "empty",
  autoFallback = false,
  fallbackUsed = false,
} = {}) {
  if (
    outcome !== "empty" ||
    Number(resultCount) > 0 ||
    !selectedPlugin ||
    selectedPlugin === "all"
  ) {
    return { action: "none", nextFallbackUsed: Boolean(fallbackUsed) };
  }
  if (autoFallback && !fallbackUsed) {
    return { action: "auto-all", nextFallbackUsed: true };
  }
  return { action: "offer-all", nextFallbackUsed: Boolean(fallbackUsed) };
}

/**
 * Client-side validator matching server `validateTorrentAddUrl`.
 */
export function validateDirectAddUrl(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Enter a magnet link or torrent URL." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a magnet link or torrent URL." };
  }
  if (trimmed.length > 4096) {
    return { ok: false, error: "Link is too long (max 4096 characters)." };
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: "Link contains invalid control characters." };
  }
  if (trimmed.toLowerCase().startsWith("magnet:")) {
    if (!/^magnet:\?/i.test(trimmed)) {
      return { ok: false, error: "Magnet link must start with magnet:?" };
    }
    if (!/[?&]xt=urn:(btih|btmh):[A-Za-z0-9]{16,}/i.test(trimmed)) {
      return { ok: false, error: "Magnet link must include a btih or btmh info hash." };
    }
    return { ok: true, value: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "Only magnet:, http://, and https:// links are allowed." };
    }
    if (!parsed.hostname) {
      return { ok: false, error: "URL must include a hostname." };
    }
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, error: "Enter a valid magnet link or http(s) torrent URL." };
  }
}
