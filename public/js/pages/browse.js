// Shared Movies / TV browse page: filter chips, Discover bottom sheet,
// 2-column poster grid and infinite scroll.
import { api } from "../api.js";
import { createChipScroller } from "../components/chip-scroller.js";
import { createBottomSheet } from "../components/bottom-sheet.js";
import { createEmptyState } from "../components/empty-state.js";
import { haptic } from "../components/haptics.js";
import { iconElement } from "../icons.js";
import { showToast } from "../components/toast.js";
import { imageUrl } from "../format.js";
import {
  BROWSE_FILTERS,
  DISCOVER_SORTS,
  DISCOVER_SORT_LABELS,
  DISCOVER_YEAR_RANGE,
  RATING_OPTIONS,
  buildDiscoverQuery,
  createDiscoverState,
  createInfiniteList,
  discoverQueryKey,
} from "../list.js";
import { createBoundedCache } from "../ux.js";
import {
  LANGUAGE_OPTIONS,
  PROVIDER_OPTIONS,
  RUNTIME_OPTIONS,
  normalizeWatchRegion,
  pickSurpriseItem,
} from "../smart-discovery.js";

// Remember Discover filters and browse list cache across navigations.
const browseListCache = createBoundedCache(12);
const discoverStates = {
  movie: createDiscoverState(),
  tv: createDiscoverState(),
};

function copyDiscoverState(state) {
  return {
    genres: [...state.genres],
    excludeGenres: [...(state.excludeGenres ?? [])],
    year: state.year,
    rating: state.rating,
    sort: state.sort,
    maxRuntime: state.maxRuntime ?? "",
    language: state.language ?? "",
    watchProvider: state.watchProvider ?? "",
    watchRegion: state.watchRegion ?? "US",
  };
}

function discoverSummaryParts(mediaType, state, genres) {
  const query = buildDiscoverQuery(mediaType, state);
  const yearKey =
    mediaType === "movie" ? "primary_release_year" : "first_air_date_year";

  let genreText = "All genres";
  if (query.with_genres) {
    const ids = query.with_genres.split(",").map(Number);
    const names = ids.map(
      (id) => genres.find((genre) => genre.id === id)?.name ?? `#${id}`,
    );
    genreText = names.join(", ");
  }

  const yearText = query[yearKey] ?? "Any year";
  const ratingText = query["vote_average.gte"]
    ? `${query["vote_average.gte"]}+ rating`
    : "Any rating";
  const sortText =
    DISCOVER_SORT_LABELS[query.sort_by ?? "popularity.desc"] ?? "Popularity";

  return [genreText, yearText, ratingText, sortText];
}

export function createBrowsePage({
  type = "movie",
  params = {},
  query,
  signal,
  navigate,
} = {}) {
  const mediaType = type === "tv" ? "tv" : "movie";
  const routeBase = mediaType === "movie" ? "/movies" : "/tv";
  const filters = BROWSE_FILTERS[mediaType];
  const currentFilter = filters.some((item) => item.key === params.filter)
    ? params.filter
    : filters[0].key;
  const discoverState = discoverStates[mediaType];

  const section = document.createElement("section");
  section.className = "page page--browse";

  const chipScroller = createChipScroller({
    items: filters.map((item) => ({ value: item.key, label: item.label })),
    value: currentFilter,
    label: mediaType === "movie" ? "Movie filters" : "TV filters",
    onChange(next) {
      if (next === currentFilter) return;
      if (next === "discover") {
        navigate(`${routeBase}/discover?discover=1`);
      } else {
        navigate(`${routeBase}/${next}`);
      }
    },
  });

  section.append(chipScroller.element);

  // ---- Discover summary row ------------------------------------------------
  let summaryText = null;
  let editFiltersButton = null;
  if (currentFilter === "discover") {
    const summary = document.createElement("div");
    summary.className = "discover-summary";

    summaryText = document.createElement("span");
    summaryText.className = "discover-summary__text";

    editFiltersButton = document.createElement("button");
    editFiltersButton.type = "button";
    editFiltersButton.className = "btn btn--sm";
    editFiltersButton.textContent = "Edit filters";

    summary.append(summaryText, editFiltersButton);
    section.append(summary);
  }

  // ---- Infinite list -------------------------------------------------------
  const list = createInfiniteList({
    mediaType,
    cache: browseListCache,
    getKey: () =>
      currentFilter === "discover"
        ? discoverQueryKey(mediaType, discoverState)
        : `${mediaType}:${currentFilter}`,
    fetchPage: (page) => {
      if (currentFilter === "discover") {
        const discoverParams = {
          ...buildDiscoverQuery(mediaType, discoverState),
          page,
        };
        return mediaType === "movie"
          ? api.tmdbMovies("discover", discoverParams, { signal })
          : api.tmdbTv("discover", discoverParams, { signal });
      }
      return mediaType === "movie"
        ? api.tmdbMovies(currentFilter, { page }, { signal })
        : api.tmdbTv(currentFilter, { page }, { signal });
    },
    emptyState: () =>
      createEmptyState({
        iconName: mediaType === "movie" ? "film" : "tv",
        heading: "No titles found",
        description:
          currentFilter === "discover"
            ? "Try widening your Discover filters."
            : "Nothing here right now. Try another filter.",
      }),
    signal,
  });

  section.append(list.element);

  // ---- Surprise Me quick-pick sheet ---------------------------------------
  let lastSurpriseKey = null;
  const surpriseSheet = createBottomSheet({
    title: "Surprise Pick",
    snapPoints: ["full"],
    className: "surprise-sheet",
  });

  function showSurprisePick() {
    const pool = list.getState()?.items ?? [];
    if (pool.length === 0) {
      showToast("Wait for titles to load first.");
      return;
    }
    const picked = pickSurpriseItem(
      pool.map((item) => ({ ...item, mediaType })),
      { lastKey: lastSurpriseKey },
    );
    if (!picked) return;
    lastSurpriseKey = `${mediaType}:${picked.id}`;
    const wrap = document.createElement("div");
    wrap.className = "surprise-card";
    const posterUrl = imageUrl(picked.posterPath, "w342");
    if (posterUrl) {
      const img = document.createElement("img");
      img.className = "surprise-card__poster";
      img.src = posterUrl;
      img.alt = picked.title;
      wrap.append(img);
    }
    const titleEl = document.createElement("h3");
    titleEl.className = "surprise-card__title";
    titleEl.textContent = picked.title || "Untitled";
    const metaEl = document.createElement("p");
    metaEl.className = "text-muted surprise-card__meta";
    const bits = [];
    if (picked.year) bits.push(String(picked.year));
    if (Number(picked.rating) > 0) bits.push(`★ ${Number(picked.rating).toFixed(1)}`);
    metaEl.textContent = bits.join(" · ");
    const actionsRow = document.createElement("div");
    actionsRow.className = "surprise-card__actions";
    const again = document.createElement("button");
    again.type = "button";
    again.className = "btn btn--ghost";
    again.textContent = "Pick another";
    again.addEventListener("click", () => {
      haptic(6);
      showSurprisePick();
    });
    const openLink = document.createElement("a");
    openLink.className = "btn btn--primary";
    openLink.href = `/${mediaType}/${picked.id}`;
    openLink.textContent = "Open";
    openLink.addEventListener("click", () => surpriseSheet.close());
    actionsRow.append(again, openLink);
    wrap.append(titleEl, metaEl, actionsRow);
    surpriseSheet.setContent(wrap);
    surpriseSheet.open();
  }

  const surpriseRow = document.createElement("div");
  surpriseRow.className = "browse-surprise-row";
  const surpriseBtn = document.createElement("button");
  surpriseBtn.type = "button";
  surpriseBtn.className = "btn btn--sm btn--ghost browse-surprise-btn";
  const sparkIcon = iconElement("sparkles", { size: 16 });
  if (sparkIcon) surpriseBtn.append(sparkIcon);
  surpriseBtn.append(document.createTextNode("Surprise me"));
  surpriseBtn.addEventListener("click", () => {
    haptic(6);
    showSurprisePick();
  });
  surpriseRow.append(surpriseBtn);
  section.insertBefore(surpriseRow, list.element);

  // ---- Discover bottom sheet ----------------------------------------------
  const sheet = createBottomSheet({
    title: `Discover ${mediaType === "movie" ? "Movies" : "TV Shows"}`,
    snapPoints: ["full"],
    className: "discover-sheet",
  });

  let genres = [];
  let genresStatus = "idle"; // idle | loading | ready | error
  let genresError = null;
  let draft = copyDiscoverState(discoverState);

  const form = document.createElement("div");
  form.className = "discover-form";

  // Genres
  const genreSection = document.createElement("div");
  genreSection.className = "discover-section";
  const genreLabel = document.createElement("span");
  genreLabel.className = "discover-label";
  genreLabel.textContent = "Genres";
  const genreChips = document.createElement("div");
  genreChips.className = "discover-genres";
  genreSection.append(genreLabel, genreChips);

  // Year
  const yearSection = document.createElement("label");
  yearSection.className = "discover-section";
  const yearLabel = document.createElement("span");
  yearLabel.className = "discover-label";
  yearLabel.textContent =
    mediaType === "movie" ? "Release year" : "First air year";
  const yearInput = document.createElement("input");
  yearInput.type = "number";
  yearInput.className = "input discover-year";
  yearInput.inputMode = "numeric";
  yearInput.min = String(DISCOVER_YEAR_RANGE.min);
  yearInput.max = String(DISCOVER_YEAR_RANGE.max);
  yearInput.placeholder = "Any year";
  yearInput.setAttribute("aria-label", yearLabel.textContent);
  yearInput.addEventListener("input", () => {
    draft.year = yearInput.value;
  });
  yearSection.append(yearLabel, yearInput);

  // Min rating
  const ratingSection = document.createElement("label");
  ratingSection.className = "discover-section";
  const ratingLabel = document.createElement("span");
  ratingLabel.className = "discover-label";
  ratingLabel.textContent = "Minimum rating";
  const ratingSelect = document.createElement("select");
  ratingSelect.className = "select discover-rating";
  ratingSelect.setAttribute("aria-label", "Minimum rating");
  for (const option of RATING_OPTIONS) {
    const el = document.createElement("option");
    el.value = option.value;
    el.textContent = option.label;
    ratingSelect.append(el);
  }
  ratingSelect.addEventListener("change", () => {
    draft.rating = ratingSelect.value;
  });
  ratingSection.append(ratingLabel, ratingSelect);

  // Sort
  const sortSection = document.createElement("label");
  sortSection.className = "discover-section";
  const sortLabel = document.createElement("span");
  sortLabel.className = "discover-label";
  sortLabel.textContent = "Sort by";
  const sortSelect = document.createElement("select");
  sortSelect.className = "select discover-sort";
  sortSelect.setAttribute("aria-label", "Sort by");
  for (const value of DISCOVER_SORTS[mediaType]) {
    const el = document.createElement("option");
    el.value = value;
    el.textContent = DISCOVER_SORT_LABELS[value] ?? value;
    sortSelect.append(el);
  }
  sortSelect.addEventListener("change", () => {
    draft.sort = sortSelect.value;
  });
  sortSection.append(sortLabel, sortSelect);

  // Exclude genres
  const excludeSection = document.createElement("div");
  excludeSection.className = "discover-section";
  const excludeLabel = document.createElement("span");
  excludeLabel.className = "discover-label";
  excludeLabel.textContent = "Exclude genres";
  const excludeChips = document.createElement("div");
  excludeChips.className = "discover-genres";
  excludeSection.append(excludeLabel, excludeChips);

  // Max runtime
  const runtimeSection = document.createElement("label");
  runtimeSection.className = "discover-section";
  const runtimeLabel = document.createElement("span");
  runtimeLabel.className = "discover-label";
  runtimeLabel.textContent = "Max runtime";
  const runtimeSelect = document.createElement("select");
  runtimeSelect.className = "select discover-runtime";
  runtimeSelect.setAttribute("aria-label", "Max runtime");
  for (const opt of RUNTIME_OPTIONS) {
    const el = document.createElement("option");
    el.value = opt.value;
    el.textContent = opt.label;
    runtimeSelect.append(el);
  }
  runtimeSelect.addEventListener("change", () => {
    draft.maxRuntime = runtimeSelect.value;
  });
  runtimeSection.append(runtimeLabel, runtimeSelect);

  // Original language
  const langSection = document.createElement("label");
  langSection.className = "discover-section";
  const langLabel = document.createElement("span");
  langLabel.className = "discover-label";
  langLabel.textContent = "Original language";
  const langSelect = document.createElement("select");
  langSelect.className = "select discover-language";
  langSelect.setAttribute("aria-label", "Original language");
  for (const opt of LANGUAGE_OPTIONS) {
    const el = document.createElement("option");
    el.value = opt.value;
    el.textContent = opt.label;
    langSelect.append(el);
  }
  langSelect.addEventListener("change", () => {
    draft.language = langSelect.value;
  });
  langSection.append(langLabel, langSelect);

  // Streaming provider
  const providerSection = document.createElement("label");
  providerSection.className = "discover-section";
  const providerLabel = document.createElement("span");
  providerLabel.className = "discover-label";
  providerLabel.textContent = "Streaming provider";
  const providerSelect = document.createElement("select");
  providerSelect.className = "select discover-provider";
  providerSelect.setAttribute("aria-label", "Streaming provider");
  for (const opt of PROVIDER_OPTIONS) {
    const el = document.createElement("option");
    el.value = opt.value;
    el.textContent = opt.label;
    providerSelect.append(el);
  }
  providerSelect.addEventListener("change", () => {
    draft.watchProvider = providerSelect.value;
  });
  providerSection.append(providerLabel, providerSelect);

  // Actions
  const actions = document.createElement("div");
  actions.className = "discover-actions";

  const resetButton = document.createElement("button");
  resetButton.type = "button";
  resetButton.className = "btn btn--ghost";
  resetButton.textContent = "Reset";

  const applyButton = document.createElement("button");
  applyButton.type = "button";
  applyButton.className = "btn btn--primary";
  applyButton.textContent = "Apply";

  actions.append(resetButton, applyButton);
  form.append(
    genreSection,
    excludeSection,
    runtimeSection,
    langSection,
    providerSection,
    yearSection,
    ratingSection,
    sortSection,
    actions,
  );
  sheet.setContent(form);

  function renderGenreChips() {
    genreChips.replaceChildren();
    excludeChips.replaceChildren();
    if (genresStatus === "loading" || genresStatus === "idle") {
      const loading = document.createElement("span");
      loading.className = "discover-hint text-muted";
      loading.textContent = "Loading genres…";
      genreChips.append(loading);
      return;
    }
    if (genresStatus === "error") {
      const message = document.createElement("span");
      message.className = "discover-hint text-muted";
      message.textContent = genresError || "Could not load genres.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--sm";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => {
        haptic(6);
        loadGenres();
      });
      genreChips.append(message, retry);
      return;
    }
    if (genres.length === 0) {
      const empty = document.createElement("span");
      empty.className = "discover-hint text-muted";
      empty.textContent = "No genres available.";
      genreChips.append(empty);
      return;
    }
    for (const genre of genres) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip discover-genre";
      chip.textContent = genre.name;
      chip.dataset.genreId = String(genre.id);
      const selected = draft.genres.includes(genre.id);
      chip.classList.toggle("is-active", selected);
      chip.setAttribute("aria-pressed", String(selected));
      chip.addEventListener("click", () => {
        haptic(6);
        if (draft.genres.includes(genre.id)) {
          draft.genres = draft.genres.filter((id) => id !== genre.id);
        } else {
          draft.genres = [...draft.genres, genre.id];
          draft.excludeGenres = (draft.excludeGenres ?? []).filter((id) => id !== genre.id);
        }
        renderGenreChips();
      });
      genreChips.append(chip);

      const exChip = document.createElement("button");
      exChip.type = "button";
      exChip.className = "chip discover-genre discover-genre--exclude";
      exChip.textContent = genre.name;
      exChip.dataset.excludeGenreId = String(genre.id);
      const excluded = (draft.excludeGenres ?? []).includes(genre.id);
      exChip.classList.toggle("is-active", excluded);
      exChip.setAttribute("aria-pressed", String(excluded));
      exChip.addEventListener("click", () => {
        haptic(6);
        if ((draft.excludeGenres ?? []).includes(genre.id)) {
          draft.excludeGenres = draft.excludeGenres.filter((id) => id !== genre.id);
        } else {
          draft.excludeGenres = [...(draft.excludeGenres ?? []), genre.id];
          draft.genres = draft.genres.filter((id) => id !== genre.id);
        }
        renderGenreChips();
      });
      excludeChips.append(exChip);
    }
  }

  function syncControls() {
    yearInput.value = draft.year;
    ratingSelect.value = RATING_OPTIONS.some((o) => o.value === draft.rating)
      ? draft.rating
      : "";
    sortSelect.value = DISCOVER_SORTS[mediaType].includes(draft.sort)
      ? draft.sort
      : DISCOVER_SORTS[mediaType][0];
    runtimeSelect.value = RUNTIME_OPTIONS.some((o) => o.value === (draft.maxRuntime ?? ""))
      ? (draft.maxRuntime ?? "")
      : "";
    langSelect.value = LANGUAGE_OPTIONS.some((o) => o.value === (draft.language ?? ""))
      ? (draft.language ?? "")
      : "";
    providerSelect.value = PROVIDER_OPTIONS.some((o) => o.value === (draft.watchProvider ?? ""))
      ? (draft.watchProvider ?? "")
      : "";
    renderGenreChips();
  }

  async function loadGenres() {
    if (genresStatus === "loading") return;
    genresStatus = "loading";
    genresError = null;
    renderGenreChips();
    try {
      const response = await api.tmdbGenres(mediaType, { signal });
      if (signal?.aborted) return;
      genres = Array.isArray(response?.genres) ? response.genres : [];
      genresStatus = "ready";
      renderGenreChips();
      updateSummary();
    } catch (err) {
      if (signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      genresStatus = "error";
      genresError = err?.message || "Could not load genres.";
      renderGenreChips();
    }
  }

  function updateSummary() {
    if (!summaryText) return;
    summaryText.textContent = discoverSummaryParts(
      mediaType,
      discoverState,
      genres,
    ).join(" · ");
  }

  function commitDraft() {
    discoverState.genres = [...draft.genres];
    discoverState.excludeGenres = [...(draft.excludeGenres ?? [])];
    discoverState.year = String(draft.year ?? "").trim();
    discoverState.rating = String(draft.rating ?? "");
    discoverState.maxRuntime = String(draft.maxRuntime ?? "");
    discoverState.language = String(draft.language ?? "");
    discoverState.watchProvider = String(draft.watchProvider ?? "");
    discoverState.watchRegion = normalizeWatchRegion(draft.watchRegion ?? discoverState.watchRegion);
    discoverState.sort = DISCOVER_SORTS[mediaType].includes(draft.sort)
      ? draft.sort
      : DISCOVER_SORTS[mediaType][0];
    updateSummary();
    list.reset(
      discoverQueryKey(mediaType, discoverState),
    );
  }

  function openDiscoverSheet() {
    draft = copyDiscoverState(discoverState);
    syncControls();
    if (genresStatus === "idle") void loadGenres();
    sheet.open();
  }

  applyButton.addEventListener("click", () => {
    haptic(8);
    commitDraft();
    sheet.close();
  });

  resetButton.addEventListener("click", () => {
    haptic(6);
    draft = createDiscoverState();
    syncControls();
    commitDraft();
    sheet.close();
  });

  if (editFiltersButton) {
    editFiltersButton.addEventListener("click", () => {
      haptic(6);
      openDiscoverSheet();
    });
  }

  if (currentFilter === "discover") {
    updateSummary();
    void loadGenres();
    if (query?.get?.("discover") === "1") {
      openDiscoverSheet();
    }
  }

  // Kick off the first page load (observer handles subsequent pages).
  list.reset(
    currentFilter === "discover"
      ? discoverQueryKey(mediaType, discoverState)
      : `${mediaType}:${currentFilter}`,
  );

  function cleanup() {
    list.destroy();
    sheet.destroy();
    surpriseSheet.destroy();
  }

  return {
    element: section,
    cleanup,
    title: mediaType === "movie" ? "Movies" : "TV Shows",
  };
}
