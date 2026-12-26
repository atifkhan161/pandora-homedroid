// Shared formatting, escaping and route-filter helpers (plain ES module).

export const IMAGE_SIZES = Object.freeze([
  "w200",
  "w342",
  "w500",
  "w780",
  "w1280",
  "original",
]);

const IMAGE_BASE = "https://image.tmdb.org/t/p/";
const DEFAULT_IMAGE_SIZE = "w500";

export const MOVIE_FILTERS = Object.freeze([
  { key: "trending-day", label: "Trending Day" },
  { key: "trending-week", label: "Trending Week" },
  { key: "popular", label: "Popular" },
  { key: "top-rated", label: "Top Rated" },
  { key: "now-playing", label: "Now Playing" },
  { key: "upcoming", label: "Upcoming" },
  { key: "discover", label: "Discover" },
]);

export const TV_FILTERS = Object.freeze([
  { key: "trending-day", label: "Trending Day" },
  { key: "trending-week", label: "Trending Week" },
  { key: "popular", label: "Popular" },
  { key: "top-rated", label: "Top Rated" },
  { key: "on-the-air", label: "On The Air" },
  { key: "airing-today", label: "Airing Today" },
  { key: "discover", label: "Discover" },
]);

export const MOVIE_FILTER_KEYS = Object.freeze(
  MOVIE_FILTERS.map((item) => item.key),
);
export const TV_FILTER_KEYS = Object.freeze(TV_FILTERS.map((item) => item.key));

export function isMovieFilter(key) {
  return MOVIE_FILTER_KEYS.includes(key);
}

export function isTvFilter(key) {
  return TV_FILTER_KEYS.includes(key);
}

export function filterLabel(type, key) {
  const list = type === "tv" ? TV_FILTERS : MOVIE_FILTERS;
  return list.find((item) => item.key === key)?.label ?? key;
}

const ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape a value for safe interpolation into HTML text or attributes. */
export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

/**
 * Tagged template that escapes every interpolated value. Static template
 * fragments are trusted code; values are always escaped.
 */
export function html(strings, ...values) {
  let out = "";
  for (let i = 0; i < strings.length; i += 1) {
    out += strings[i] ?? "";
    if (i < values.length) {
      const value = values[i];
      if (Array.isArray(value)) {
        out += value.map((item) => escapeHtml(item)).join("");
      } else if (value !== null && value !== undefined && value !== false) {
        out += escapeHtml(value);
      }
    }
  }
  return out;
}

/** Human-readable byte size using binary units and deterministic rounding. */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = n;
  let unitIndex = -1;
  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);
  const rounded =
    value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unitIndex]}`;
}

/** Format a minute count as `45m`, `1h`, or `1h 30m`. Invalid -> "". */
export function formatRuntime(minutes) {
  if (minutes === null || minutes === undefined || minutes === "") return "";
  const n = Number(minutes);
  if (!Number.isFinite(n) || n < 0) return "";
  const total = Math.round(n);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins}m`;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Format an ISO date (`YYYY-MM-DD`, optionally with a time) in UTC as `May 1, 2024`. */
export function formatDate(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(trimmed);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/** Build a TMDB image URL from a poster/backdrop path and allowlisted size. */
export function imageUrl(path, size = DEFAULT_IMAGE_SIZE) {
  if (typeof path !== "string") return "";
  const trimmed = path.trim();
  if (!trimmed) return "";
  const safeSize = IMAGE_SIZES.includes(size) ? size : DEFAULT_IMAGE_SIZE;
  const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${IMAGE_BASE}${safeSize}${normalizedPath}`;
}

/** Json stringify helper for empty-safe UI pieces. */
export function formatYear(dateString) {
  if (typeof dateString !== "string") return "";
  const match = /^(\d{4})/.exec(dateString.trim());
  return match ? match[1] : "";
}
