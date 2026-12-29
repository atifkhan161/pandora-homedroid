// Pure watchlist helpers shared by the watchlist page, detail page and tests.

export const WATCHLIST_FILTERS = Object.freeze([
  { key: "all", label: "All" },
  { key: "movie", label: "Movies" },
  { key: "tv", label: "TV" },
]);

export function normalizeWatchlistFilter(value) {
  return value === "movie" || value === "tv" ? value : "all";
}

export function watchlistKey(entry) {
  const mediaType = entry?.mediaType === "tv" ? "tv" : "movie";
  return `${mediaType}:${entry?.id}`;
}

function normalizeTitle(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) return null;
  return trimmed;
}

function normalizePosterPath(value) {
  if (typeof value !== "string") return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  return trimmed;
}

function normalizeYear(value) {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1800 ||
    value > 2200
  ) {
    return null;
  }
  return value;
}

function normalizeRating(value) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 10
  ) {
    return null;
  }
  return value;
}

/**
 * Build the PUT body snapshot from a TMDB detail payload. Only allowed fields
 * are kept; missing or invalid values become null so the server can validate.
 */
export function watchlistEntryFromDetail(detail, _mediaType = "movie") {
  const item = detail && typeof detail === "object" ? detail : {};
  return {
    title: normalizeTitle(item.title),
    posterPath: normalizePosterPath(item.posterPath),
    year: normalizeYear(item.year),
    rating: normalizeRating(item.rating),
  };
}

export function filterWatchlist(items, filter) {
  const list = Array.isArray(items) ? items : [];
  const active = normalizeWatchlistFilter(filter);
  if (active === "all") return [...list];
  return list.filter((entry) => entry?.mediaType === active);
}

// ---- Bookmark toggle reducer ----------------------------------------------

export function createToggleState({ saved = false, known = true } = {}) {
  const isKnown = known !== false;
  return {
    saved: isKnown ? Boolean(saved) : false,
    pending: false,
    known: isKnown,
    previousSaved: null,
  };
}

export function watchlistToggleReducer(state, action) {
  const current = state ?? createToggleState();
  switch (action?.type) {
    case "load": {
      const known = action.known !== false;
      return {
        saved: known ? Boolean(action.saved) : false,
        pending: false,
        known,
        previousSaved: null,
      };
    }
    case "begin": {
      if (current.pending) return current;
      return {
        saved: current.known ? !current.saved : false,
        pending: true,
        known: current.known,
        previousSaved: current.saved,
      };
    }
    case "commit":
      return {
        saved: Boolean(action.saved),
        pending: false,
        known: true,
        previousSaved: null,
      };
    case "fail": {
      if (!current.pending) return current;
      const restored = current.previousSaved ?? current.saved;
      return {
        saved: current.known ? restored : false,
        pending: false,
        known: current.known,
        previousSaved: null,
      };
    }
    case "reset":
      return createToggleState(action);
    default:
      return current;
  }
}
