// Watchlist page: fresh list load, All/Movies/TV filter, poster grid with
// sibling remove controls, and empty/error/retry states.
import { api } from "../api.js";
import { iconElement } from "../icons.js";
import { createSegmented } from "../components/segmented.js";
import { createEmptyState } from "../components/empty-state.js";
import { createPosterCard } from "../components/poster-card.js";
import { createPosterGridSkeleton } from "../components/skeleton.js";
import { createBottomSheet } from "../components/bottom-sheet.js";
import { haptic } from "../components/haptics.js";
import { showToast } from "../components/toast.js";
import { imageUrl } from "../format.js";
import { pickSurpriseItem } from "../smart-discovery.js";
import {
  WATCHLIST_FILTERS,
  filterWatchlist,
  normalizeWatchlistFilter,
  watchlistKey,
} from "../watchlist.js";

const MOVIES_HREF = "/movies/trending-week";
const TV_HREF = "/tv/trending-week";

export function createWatchlistPage({ signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--watchlist";

  const toolbar = document.createElement("div");
  toolbar.className = "watchlist-toolbar";

  const content = document.createElement("div");
  content.className = "watchlist-content";

  let destroyed = false;
  let generation = 0;
  let loadState = "loading"; // loading | ready | error
  let errorMessage = "";
  let items = [];
  let filterKey = "all";
  let removeButtons = new Map();
  const removing = new Set();

  const segmented = createSegmented({
    options: WATCHLIST_FILTERS.map((entry) => ({
      value: entry.key,
      label: entry.label,
    })),
    value: filterKey,
    label: "Filter watchlist",
    className: "watchlist-segmented",
    onChange(next) {
      filterKey = normalizeWatchlistFilter(next);
      haptic(6);
      render();
    },
  });
  toolbar.append(segmented.element);

  const surpriseBtn = document.createElement("button");
  surpriseBtn.type = "button";
  surpriseBtn.className = "btn btn--sm btn--ghost watchlist-surprise-btn";
  const spark = iconElement("sparkles", { size: 16 });
  if (spark) surpriseBtn.append(spark);
  surpriseBtn.append(document.createTextNode("Surprise me"));
  toolbar.append(surpriseBtn);
  section.append(toolbar, content);

  let lastSurpriseKey = null;
  const surpriseSheet = createBottomSheet({
    title: "Surprise Pick",
    snapPoints: ["full"],
    className: "surprise-sheet",
  });

  function showSurprisePick() {
    const pool = filterWatchlist(items, filterKey);
    if (pool.length === 0) {
      showToast("No saved titles in this filter.");
      return;
    }
    const picked = pickSurpriseItem(pool, { lastKey: lastSurpriseKey });
    if (!picked) return;
    lastSurpriseKey = watchlistKey(picked);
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
    openLink.href = `/${picked.mediaType}/${picked.id}`;
    openLink.textContent = "Open";
    openLink.addEventListener("click", () => surpriseSheet.close());
    actionsRow.append(again, openLink);
    wrap.append(titleEl, metaEl, actionsRow);
    surpriseSheet.setContent(wrap);
    surpriseSheet.open();
  }

  surpriseBtn.addEventListener("click", () => {
    haptic(6);
    showSurprisePick();
  });

  function renderState(panel) {
    const wrap = document.createElement("div");
    wrap.className = "watchlist-state";
    wrap.append(panel);
    content.replaceChildren(wrap);
  }

  function renderEmpty() {
    const panel = createEmptyState({
      iconName: "bookmark",
      heading: "Your watchlist is empty",
      description:
        "Bookmark a movie or TV show from its detail page and it will show up here.",
    });
    const links = document.createElement("div");
    links.className = "watchlist-empty__links";
    const movies = document.createElement("a");
    movies.className = "btn btn--primary";
    movies.href = MOVIES_HREF;
    movies.textContent = "Browse Movies";
    const tv = document.createElement("a");
    tv.className = "btn";
    tv.href = TV_HREF;
    tv.textContent = "Browse TV";
    links.append(movies, tv);
    panel.append(links);
    renderState(panel);
  }

  function renderError() {
    const panel = createEmptyState({
      iconName: "alert-triangle",
      heading: "Couldn't load your watchlist",
      description: errorMessage || "Something went wrong. Try again.",
    });
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--sm";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => {
      haptic(6);
      void load();
    });
    panel.append(retry);
    renderState(panel);
  }

  function renderFilteredEmpty() {
    const label =
      WATCHLIST_FILTERS.find((entry) => entry.key === filterKey)?.label ??
      filterKey;
    renderState(
      createEmptyState({
        iconName: filterKey === "tv" ? "tv" : "film",
        heading: `No ${label.toLowerCase()} in your watchlist`,
        description: "Try the All filter or bookmark a title from its detail page.",
      }),
    );
  }

  function paintRemoveButton(button, pending) {
    button.disabled = pending;
    button.setAttribute("aria-busy", String(pending));
    const iconNode = iconElement(pending ? "loader-circle" : "bookmark-check", {
      size: 20,
    });
    if (iconNode) {
      if (pending) iconNode.classList.add("bookmark-button__spinner");
      button.replaceChildren(iconNode);
    }
  }

  function renderGrid(visible) {
    const grid = document.createElement("div");
    grid.className = "poster-grid watchlist-grid";
    removeButtons = new Map();

    for (const entry of visible) {
      const key = watchlistKey(entry);
      const tile = document.createElement("div");
      tile.className = "watchlist-tile";
      tile.dataset.key = key;

      const card = createPosterCard(entry, {
        mediaType: entry.mediaType,
        onSelect: () => haptic(6),
      });

      const pending = removing.has(key);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button watchlist-tile__remove";
      remove.dataset.action = "remove";
      remove.dataset.key = key;
      remove.setAttribute(
        "aria-label",
        `Remove ${entry.title} from watchlist`,
      );
      remove.title = "Remove from watchlist";
      paintRemoveButton(remove, pending);
      remove.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        haptic(6);
        void removeEntry(entry);
      });
      removeButtons.set(key, remove);

      tile.append(card, remove);
      grid.append(tile);
    }

    content.replaceChildren(grid);
  }

  function render() {
    if (loadState === "loading") {
      toolbar.hidden = true;
      content.setAttribute("aria-busy", "true");
      content.replaceChildren(createPosterGridSkeleton(6));
      return;
    }
    content.setAttribute("aria-busy", "false");
    if (loadState === "error") {
      toolbar.hidden = true;
      renderError();
      return;
    }
    if (items.length === 0) {
      toolbar.hidden = true;
      renderEmpty();
      return;
    }

    toolbar.hidden = false;
    const visible = filterWatchlist(items, filterKey);
    if (visible.length === 0) {
      renderFilteredEmpty();
      return;
    }
    renderGrid(visible);
  }

  function restoreEntry(entry, index) {
    const key = watchlistKey(entry);
    if (items.some((item) => watchlistKey(item) === key)) return;
    const next = [...items];
    const insertAt = Math.min(Math.max(0, index), next.length);
    next.splice(insertAt, 0, entry);
    items = next;
    render();
  }

  async function undoRemove(entry, index) {
    const key = watchlistKey(entry);
    if (removing.has(key)) return;
    removing.add(key);
    restoreEntry(entry, index);
    try {
      const result = await api.watchlistAdd(
        entry.mediaType,
        entry.id,
        {
          title: entry.title,
          posterPath: entry.posterPath ?? null,
          year: entry.year ?? null,
          rating: entry.rating ?? null,
        },
        { signal },
      );
      if (destroyed || signal?.aborted) return;
      removing.delete(key);
      if (result?.item) {
        items = items.map((item) =>
          watchlistKey(item) === key ? result.item : item,
        );
        render();
      }
      haptic(8);
    } catch (err) {
      if (destroyed || signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      removing.delete(key);
      items = items.filter((item) => watchlistKey(item) !== key);
      render();
      showToast("Could not restore title. Try again.", { type: "error" });
    }
  }

  async function removeEntry(entry) {
    const key = watchlistKey(entry);
    if (removing.has(key)) return;
    const originalIndex = items.findIndex((item) => watchlistKey(item) === key);
    if (originalIndex === -1) return;

    removing.add(key);
    items = items.filter((item) => watchlistKey(item) !== key);
    render();

    try {
      await api.watchlistRemove(entry.mediaType, entry.id, { signal });
      if (destroyed || signal?.aborted) return;
      removing.delete(key);
      haptic(8);
      showToast(`Removed ${entry.title}`, {
        type: "info",
        duration: 4500,
        actionLabel: "Undo",
        onAction: () => {
          void undoRemove(entry, originalIndex);
        },
      });
    } catch (err) {
      if (destroyed || signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      removing.delete(key);
      restoreEntry(entry, originalIndex);
      showToast(
        err?.message || "Could not remove from watchlist. Try again.",
        { type: "error" },
      );
    }
  }

  async function load() {
    const gen = ++generation;
    loadState = "loading";
    errorMessage = "";
    render();
    try {
      const data = await api.watchlist({ signal });
      if (destroyed || gen !== generation || signal?.aborted) return;
      items = Array.isArray(data?.items) ? data.items : [];
      loadState = "ready";
      render();
    } catch (err) {
      if (destroyed || gen !== generation || signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      loadState = "error";
      errorMessage =
        err && typeof err.message === "string" && err.message.trim()
          ? err.message
          : "Could not load your watchlist.";
      render();
    }
  }

  function cleanup() {
    destroyed = true;
    generation += 1;
    removeButtons = new Map();
    surpriseSheet.destroy();
  }

  void load();

  return {
    element: section,
    cleanup,
    title: "Watchlist",
  };
}
