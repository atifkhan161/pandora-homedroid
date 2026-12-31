// Infinite-scroll list controller + pure list state reducer + discover query
// builder. The pure exports are DOM-free so they can be property-tested in Bun.
import { MOVIE_FILTERS, TV_FILTERS } from "./format.js";
import { createPosterCard } from "./components/poster-card.js";
import { createPosterSkeleton } from "./components/skeleton.js";
import { haptic } from "./components/haptics.js";
import { sanitizePowerDiscoverFilters } from "./smart-discovery.js";

export const MAX_PAGE = 500;

export const BROWSE_FILTERS = Object.freeze({
  movie: MOVIE_FILTERS,
  tv: TV_FILTERS,
});

export const DISCOVER_SORTS = Object.freeze({
  movie: Object.freeze([
    "popularity.desc",
    "vote_average.desc",
    "primary_release_date.desc",
  ]),
  tv: Object.freeze([
    "popularity.desc",
    "vote_average.desc",
    "first_air_date.desc",
  ]),
});

export const DISCOVER_SORT_LABELS = Object.freeze({
  "popularity.desc": "Popularity",
  "vote_average.desc": "Rating",
  "primary_release_date.desc": "Release date",
  "first_air_date.desc": "First air date",
});

export const DISCOVER_YEAR_RANGE = Object.freeze({ min: 1870, max: 2100 });

export const RATING_OPTIONS = Object.freeze([
  { value: "", label: "Any rating" },
  { value: "5", label: "5+" },
  { value: "6", label: "6+" },
  { value: "7", label: "7+" },
  { value: "8", label: "8+" },
  { value: "9", label: "9+" },
]);

export const DISCOVER_DEFAULTS = Object.freeze({
  genres: Object.freeze([]),
  excludeGenres: Object.freeze([]),
  year: "",
  rating: "",
  sort: "popularity.desc",
  maxRuntime: "",
  language: "",
  watchProvider: "",
  watchRegion: "US",
});

export function createDiscoverState() {
  return {
    genres: [],
    excludeGenres: [],
    year: "",
    rating: "",
    sort: "popularity.desc",
    maxRuntime: "",
    language: "",
    watchProvider: "",
    watchRegion: "US",
  };
}

// ---- Pure list reducer -----------------------------------------------------

export function createListState(key = null) {
  return {
    key,
    items: [],
    page: 0,
    totalPages: 0,
    totalResults: 0,
    exhausted: false,
    status: "idle",
    error: null,
  };
}

export function resetListState(state, key) {
  if (state && state.key === key) return state;
  return createListState(key);
}

export function applyListPage(state, payload = {}) {
  const key = payload?.key ?? state?.key ?? null;
  const base = state && state.key === key ? state : createListState(key);

  const rawPage = Number(payload?.page);
  const page = Number.isFinite(rawPage)
    ? Math.min(Math.max(1, Math.trunc(rawPage)), MAX_PAGE)
    : Math.max(1, base.page + 1);

  const rawTotalPages = Number(payload?.totalPages);
  const totalPages = Number.isFinite(rawTotalPages)
    ? Math.min(Math.max(0, Math.trunc(rawTotalPages)), MAX_PAGE)
    : base.totalPages;

  const rawTotalResults = Number(payload?.totalResults);
  const totalResults = Number.isFinite(rawTotalResults)
    ? Math.max(0, Math.trunc(rawTotalResults))
    : base.totalResults;

  const results = Array.isArray(payload?.results) ? payload.results : [];
  const seen = new Set(base.items.map((item) => item.id));
  const items = [...base.items];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }

  const exhausted = page >= totalPages || page >= MAX_PAGE;
  return {
    ...base,
    items,
    page,
    totalPages,
    totalResults,
    exhausted,
    status: "ready",
    error: null,
  };
}

export function setListLoading(state) {
  return { ...state, status: "loading", error: null };
}

export function setListError(state, error) {
  const message =
    typeof error === "string"
      ? error
      : error && typeof error.message === "string" && error.message
        ? error.message
        : "Could not load titles.";
  return { ...state, status: "error", error: message };
}

export function createListCache() {
  const map = new Map();
  return {
    get(key) {
      return map.get(key);
    },
    set(key, value) {
      map.set(key, value);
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

// ---- Discover query builder ------------------------------------------------

function normalizeGenres(value) {
  let parts;
  if (Array.isArray(value)) parts = value;
  else if (typeof value === "string") parts = value.split(",");
  else return undefined;

  const ids = [];
  for (const part of parts) {
    let n;
    if (typeof part === "number") n = part;
    else if (typeof part === "string" && /^\d+$/.test(part.trim())) {
      n = Number(part.trim());
    } else {
      continue;
    }
    if (!Number.isSafeInteger(n) || n < 1) continue;
    if (!ids.includes(n)) ids.push(n);
  }
  return ids.length > 0 ? ids.join(",") : undefined;
}

function normalizeYear(value) {
  const { min, max } = DISCOVER_YEAR_RANGE;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < min || value > max) return undefined;
    return String(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d{4}$/.test(trimmed)) return undefined;
    const year = Number(trimmed);
    if (year < min || year > max) return undefined;
    return trimmed;
  }
  return undefined;
}

function normalizeRating(value) {
  let n;
  if (typeof value === "number") n = value;
  else if (typeof value === "string" && value.trim() !== "") {
    n = Number(value.trim());
  } else {
    return undefined;
  }
  if (!Number.isFinite(n) || n < 0 || n > 10) return undefined;
  return String(n);
}

function normalizeSort(type, value) {
  if (typeof value !== "string") return undefined;
  const allowed = DISCOVER_SORTS[type] ?? DISCOVER_SORTS.movie;
  return allowed.includes(value) ? value : undefined;
}

export function buildDiscoverQuery(type, filters = {}) {
  const mediaType = type === "tv" ? "tv" : "movie";
  const input =
    filters && typeof filters === "object" && !Array.isArray(filters)
      ? filters
      : {};
  const out = {};

  const genres = normalizeGenres(input.genres);
  if (genres !== undefined) out.with_genres = genres;

  const year = normalizeYear(input.year);
  if (year !== undefined) {
    out[
      mediaType === "movie" ? "primary_release_year" : "first_air_date_year"
    ] = year;
  }

  const rating = normalizeRating(input.rating);
  if (rating !== undefined) out["vote_average.gte"] = rating;

  const sort = normalizeSort(mediaType, input.sort);
  if (sort !== undefined) out.sort_by = sort;

  const power = sanitizePowerDiscoverFilters(input);
  delete power.with_genres;
  Object.assign(out, power);
  if (out.with_genres && out.without_genres) {
    const inc = new Set(out.with_genres.split(","));
    const exc = out.without_genres.split(",").filter((id) => !inc.has(id));
    if (exc.length > 0) out.without_genres = exc.join(",");
    else delete out.without_genres;
  }

  return out;
}

export function discoverQueryKey(type, filters = {}) {
  const mediaType = type === "tv" ? "tv" : "movie";
  const query = buildDiscoverQuery(mediaType, filters);
  const sorted = {};
  for (const key of Object.keys(query).sort()) sorted[key] = query[key];
  return `${mediaType}:discover:${JSON.stringify(sorted)}`;
}

// ---- Infinite-scroll controller (DOM) --------------------------------------

function defaultEmptyState() {
  const box = document.createElement("div");
  box.className = "empty-state";
  const title = document.createElement("h2");
  title.className = "empty-state__title";
  title.textContent = "Nothing to show";
  const text = document.createElement("p");
  text.className = "empty-state__text text-muted";
  text.textContent = "Try another filter or check back later.";
  box.append(title, text);
  return box;
}

/**
 * Create an infinite-scrolling poster list.
 *
 * Options:
 * - mediaType: "movie" | "tv"
 * - getKey(): current filter/search key (string)
 * - fetchPage(page, key): Promise<{ page, totalPages, totalResults, results }>
 * - cache: per-key state cache (defaults to a fresh createListCache())
 * - rootMargin: IntersectionObserver root margin (default "600px 0px")
 * - emptyState(): Node rendered when a ready list has zero items
 * - onUpdate(state): called after every state change
 * - signal: AbortSignal from the router (aborts stale work on cleanup)
 */
export function createInfiniteList({
  mediaType = "movie",
  getMediaType,
  getKey,
  fetchPage,
  renderItem,
  gridClassName,
  cache = createListCache(),
  rootMargin = "600px 0px",
  emptyState,
  onUpdate,
  signal,
} = {}) {
  const root = document.createElement("div");
  root.className = "infinite-list";

  const grid = document.createElement("div");
  grid.className = "poster-grid";

  const status = document.createElement("div");
  status.className = "infinite-list__status";

  const sentinel = document.createElement("div");
  sentinel.className = "infinite-list__sentinel";
  sentinel.setAttribute("aria-hidden", "true");

  root.append(grid, status, sentinel);

  let state = createListState(null);
  let generation = 0;
  let loading = false;
  let destroyed = false;
  let observer = null;
  let renderedCount = 0;
  let initialSkeleton = false;
  let moreSkeleton = null;

  function currentKey() {
    const key = typeof getKey === "function" ? getKey() : null;
    return key === null || key === undefined ? "" : String(key);
  }

  function notify() {
    if (typeof onUpdate !== "function") return;
    try {
      onUpdate(state);
    } catch (err) {
      console.error("Infinite list onUpdate failed", err);
    }
  }

  function applyGridClass() {
    const kind =
      typeof getMediaType === "function" ? getMediaType() : mediaType;
    const custom =
      typeof gridClassName === "function"
        ? gridClassName(kind)
        : gridClassName;
    grid.className = custom ? String(custom) : "poster-grid";
  }

  function appendCards(items) {
    applyGridClass();
    const kind =
      typeof getMediaType === "function" ? getMediaType() : mediaType;
    for (let i = renderedCount; i < items.length; i += 1) {
      const node =
        typeof renderItem === "function"
          ? renderItem(items[i], { mediaType: kind, eager: i < 4 })
          : createPosterCard(items[i], {
              mediaType: kind,
              eager: i < 4,
            });
      if (node) grid.append(node);
    }
    renderedCount = items.length;
  }

  function clearMoreSkeleton() {
    if (moreSkeleton) {
      moreSkeleton.remove();
      moreSkeleton = null;
    }
  }

  function showInitialSkeletons() {
    applyGridClass();
    clearMoreSkeleton();
    const skeletons = [];
    for (let i = 0; i < 6; i += 1) skeletons.push(createPosterSkeleton());
    grid.replaceChildren(...skeletons);
    initialSkeleton = true;
    renderedCount = 0;
  }

  function showMoreSkeleton() {
    if (moreSkeleton) return;
    moreSkeleton = createPosterSkeleton();
    grid.append(moreSkeleton);
  }

  function renderItems() {
    clearMoreSkeleton();
    if (initialSkeleton) {
      grid.replaceChildren();
      initialSkeleton = false;
      renderedCount = 0;
    }
    appendCards(state.items);
  }

  function renderStatus() {
    status.replaceChildren();
    if (state.status === "error") {
      const box = document.createElement("div");
      box.className = "list-error";
      box.setAttribute("role", "alert");

      const message = document.createElement("p");
      message.className = "list-error__message";
      message.textContent = state.error || "Could not load titles.";

      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--sm";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => {
        haptic(6);
        retryLoad();
      });

      box.append(message, retry);
      status.append(box);
      return;
    }

    if (state.status === "ready" && state.items.length === 0 && state.exhausted) {
      status.append(
        typeof emptyState === "function" ? emptyState() : defaultEmptyState(),
      );
      return;
    }

    if (state.status === "ready" && state.exhausted && state.items.length > 0) {
      const end = document.createElement("p");
      end.className = "list-end";
      end.textContent = "You've reached the end";
      status.append(end);
    }
  }

  function renderAll() {
    clearMoreSkeleton();
    initialSkeleton = false;
    renderedCount = 0;
    grid.replaceChildren();
    if (state.items.length > 0) {
      appendCards(state.items);
    } else if (state.status === "loading" || state.status === "idle") {
      showInitialSkeletons();
    }
    renderStatus();
  }

  function recheckSentinel() {
    if (!observer || destroyed) return;
    try {
      observer.unobserve(sentinel);
      observer.observe(sentinel);
    } catch {
      // ignore observer errors
    }
  }

  async function loadNext() {
    if (destroyed || loading) return;
    if (signal?.aborted) return;

    const key = currentKey();
    if (state.key !== key) {
      state = cache.get(key) ?? createListState(key);
      renderAll();
    }
    if (state.exhausted && state.status === "ready") return;
    if (state.status === "error" && state.items.length > 0) return;

    const nextPage = state.page + 1;
    if (nextPage > MAX_PAGE) return;

    loading = true;
    const myGen = generation;
    const hadItems = state.items.length > 0;
    state = setListLoading(state);
    if (hadItems) showMoreSkeleton();
    else showInitialSkeletons();
    renderStatus();
    notify();

    try {
      const response = await fetchPage(nextPage, key);
      if (destroyed || myGen !== generation || signal?.aborted) return;
      state = applyListPage(state, {
        key,
        page: response?.page ?? nextPage,
        totalPages: response?.totalPages ?? 0,
        totalResults: response?.totalResults ?? 0,
        results: response?.results ?? [],
      });
      cache.set(key, state);
      renderItems();
      renderStatus();
      notify();
      if (!state.exhausted) {
        requestAnimationFrame(recheckSentinel);
      }
    } catch (err) {
      if (destroyed || myGen !== generation || signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      state = setListError(state, err);
      clearMoreSkeleton();
      if (initialSkeleton) {
        grid.replaceChildren();
        initialSkeleton = false;
        renderedCount = 0;
      }
      renderStatus();
      notify();
    } finally {
      if (myGen === generation) loading = false;
    }
  }

  function retryLoad() {
    if (destroyed) return;
    if (state.status === "error") {
      state = {
        ...state,
        status: state.items.length > 0 ? "ready" : "idle",
        error: null,
      };
      renderStatus();
    }
    void loadNext();
  }

  function reset(key = currentKey()) {
    if (destroyed) return;
    generation += 1;
    loading = false;
    const cached = cache.get(key);
    if (cached) {
      state = cached;
      renderAll();
      notify();
      if (!state.exhausted) requestAnimationFrame(recheckSentinel);
      return;
    }
    state = createListState(key);
    renderAll();
    notify();
    void loadNext();
  }

  function ensureObserver() {
    if (observer || typeof IntersectionObserver === "undefined") return;
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) void loadNext();
        }
      },
      { rootMargin, threshold: 0.01 },
    );
    observer.observe(sentinel);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    generation += 1;
    loading = false;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    clearMoreSkeleton();
  }

  if (signal) {
    if (signal.aborted) destroyed = true;
    else signal.addEventListener("abort", destroy, { once: true });
  }

  ensureObserver();

  return {
    element: root,
    grid,
    reset,
    setKey: reset,
    loadNext,
    retry: retryLoad,
    getState: () => state,
    destroy,
  };
}
