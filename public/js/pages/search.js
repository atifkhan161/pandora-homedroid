// Search page: autofocused 16px field, Movies/TV segmented control, recent
// searches (localStorage), debounced TMDB search, infinite scroll.
import { api } from "../api.js";
import { createSegmented } from "../components/segmented.js";
import { createEmptyState } from "../components/empty-state.js";
import { createInfiniteList } from "../list.js";
import { iconElement } from "../icons.js";
import { haptic } from "../components/haptics.js";

export const RECENT_SEARCHES_KEY = "pandora-recent-searches";
export const MAX_RECENT_SEARCHES = 8;
export const SEARCH_DEBOUNCE_MS = 350;

function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const query = typeof entry.query === "string" ? entry.query.trim() : "";
  if (!query) return null;
  const type = entry.type === "tv" ? "tv" : entry.type === "movie" ? "movie" : null;
  if (!type) return null;
  return { query, type };
}

function entryKey(entry) {
  return `${entry.type}:${entry.query.toLowerCase()}`;
}

export function parseRecentSearches(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(data)) return [];
  const out = [];
  const seen = new Set();
  for (const item of data) {
    const entry = normalizeEntry(item);
    if (!entry) continue;
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= MAX_RECENT_SEARCHES) break;
  }
  return out;
}

export function serializeRecentSearches(list) {
  return JSON.stringify(parseRecentSearches(list));
}

export function addRecentSearch(list, entry, max = MAX_RECENT_SEARCHES) {
  const current = parseRecentSearches(list);
  const next = normalizeEntry(entry);
  if (!next) return current;
  const key = entryKey(next);
  const filtered = current.filter((item) => entryKey(item) !== key);
  const cap =
    Number.isFinite(max) && max > 0 ? Math.trunc(max) : MAX_RECENT_SEARCHES;
  return [next, ...filtered].slice(0, cap);
}

function searchKey(type, query) {
  return `search:${type === "tv" ? "tv" : "movie"}:${encodeURIComponent(query)}`;
}

function parseSearchKey(key) {
  const parts = String(key ?? "").split(":");
  const type = parts[1] === "tv" ? "tv" : "movie";
  let query = "";
  try {
    query = decodeURIComponent(parts.slice(2).join(":"));
  } catch {
    query = parts.slice(2).join(":");
  }
  return { type, query };
}

function readRecentFromStorage() {
  try {
    return parseRecentSearches(
      window.localStorage.getItem(RECENT_SEARCHES_KEY),
    );
  } catch {
    return [];
  }
}

function writeRecentToStorage(list) {
  try {
    window.localStorage.setItem(
      RECENT_SEARCHES_KEY,
      serializeRecentSearches(list),
    );
  } catch {
    // Storage may be unavailable (private mode); recents stay in memory.
  }
}

export function createSearchPage({ query, signal } = {}) {
  const initialQuery = String(query?.get?.("q") ?? "").trim();
  const initialType = query?.get?.("type") === "tv" ? "tv" : "movie";

  let currentType = initialType;
  let currentQuery = initialQuery;
  let recent = readRecentFromStorage();
  let debounceTimer = null;
  let focusTimer = null;

  const section = document.createElement("section");
  section.className = "page page--search";

  const form = document.createElement("form");
  form.className = "search-bar";
  form.setAttribute("role", "search");

  const input = document.createElement("input");
  input.type = "search";
  input.className = "search-input";
  input.name = "q";
  input.placeholder = "Search movies and TV shows";
  input.setAttribute("aria-label", "Search movies and TV shows");
  input.setAttribute("enterkeyhint", "search");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("spellcheck", "false");
  input.value = initialQuery;

  const submitButton = document.createElement("button");
  submitButton.type = "submit";
  submitButton.className = "icon-button search-submit";
  submitButton.setAttribute("aria-label", "Search");
  const searchIcon = iconElement("search", { size: 20 });
  if (searchIcon) submitButton.append(searchIcon);
  else submitButton.textContent = "Search";

  form.append(input, submitButton);

  const segmented = createSegmented({
    options: [
      { value: "movie", label: "Movies" },
      { value: "tv", label: "TV Shows" },
    ],
    value: initialType,
    label: "Search type",
    className: "search-type",
    onChange(next) {
      currentType = next === "tv" ? "tv" : "movie";
      if (currentQuery) runSearch(currentQuery, { save: false });
      else showRecent();
    },
  });

  const recentSection = document.createElement("div");
  recentSection.className = "recent-searches";

  const recentHeader = document.createElement("div");
  recentHeader.className = "recent-searches__header";

  const recentTitle = document.createElement("h2");
  recentTitle.className = "recent-searches__title";
  recentTitle.textContent = "Recent searches";

  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "recent-searches__clear";
  clearButton.textContent = "Clear";
  clearButton.addEventListener("click", () => {
    recent = [];
    writeRecentToStorage(recent);
    renderRecent();
    haptic(6);
  });

  recentHeader.append(recentTitle, clearButton);

  const recentChips = document.createElement("div");
  recentChips.className = "recent-chips";
  recentSection.append(recentHeader, recentChips);

  const resultsHost = document.createElement("div");
  resultsHost.className = "search-results";

  const list = createInfiniteList({
    getMediaType: () => currentType,
    getKey: () => searchKey(currentType, currentQuery),
    fetchPage: (page, key) => {
      const parsed = parseSearchKey(key);
      return api.tmdbSearch(parsed.type, parsed.query, page, { signal });
    },
    emptyState: () =>
      createEmptyState({
        iconName: "search",
        heading: `No results for “${currentQuery}”`,
        description:
          "Try a different spelling or switch between Movies and TV.",
      }),
    signal,
  });

  resultsHost.append(list.element);
  section.append(form, segmented.element, recentSection, resultsHost);

  function renderRecent() {
    recentChips.replaceChildren();
    recentSection.hidden = recent.length === 0;
    clearButton.hidden = recent.length === 0;
    for (const entry of recent) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip recent-chip";
      chip.textContent = entry.query;
      chip.title = entry.type === "tv" ? "TV show" : "Movie";
      chip.addEventListener("click", () => {
        haptic(6);
        input.value = entry.query;
        currentType = entry.type;
        segmented.setValue(entry.type);
        runSearch(entry.query, { save: true });
      });
      recentChips.append(chip);
    }
  }

  function showRecent() {
    list.element.hidden = true;
    renderRecent();
  }

  function runSearch(rawQuery, { save = false } = {}) {
    const trimmed = String(rawQuery ?? "").trim();
    currentQuery = trimmed;
    if (!trimmed) {
      showRecent();
      return;
    }
    if (save) {
      recent = addRecentSearch(recent, { query: trimmed, type: currentType });
      writeRecentToStorage(recent);
    }
    recentSection.hidden = true;
    list.element.hidden = false;
    list.reset(searchKey(currentType, currentQuery));
  }

  function scheduleSearch() {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const value = input.value.trim();
      if (value === currentQuery) {
        if (!value) showRecent();
        return;
      }
      runSearch(value, { save: false });
    }, SEARCH_DEBOUNCE_MS);
  }

  input.addEventListener("input", scheduleSearch);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    haptic(6);
    runSearch(input.value, { save: true });
  });

  // Autofocus once the router (and any View Transition) attaches the page.
  let focusAttempts = 0;
  function focusWhenConnected() {
    focusTimer = null;
    if (signal?.aborted) return;
    const active = document.activeElement;
    if (
      focusAttempts > 0 &&
      active &&
      active !== document.body &&
      active !== input
    ) {
      return;
    }
    if (input.isConnected || focusAttempts >= 40) {
      try {
        input.focus({ preventScroll: true });
      } catch {
        input.focus();
      }
      return;
    }
    focusAttempts += 1;
    focusTimer = setTimeout(focusWhenConnected, 32);
  }
  focusTimer = setTimeout(focusWhenConnected, 0);

  if (initialQuery) {
    runSearch(initialQuery, { save: false });
  } else {
    showRecent();
  }

  function cleanup() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (focusTimer !== null) {
      clearTimeout(focusTimer);
      focusTimer = null;
    }
    list.destroy();
  }

  return { element: section, cleanup, title: "Search" };
}
