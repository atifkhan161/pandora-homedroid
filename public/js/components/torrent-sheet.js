// Torrent search bottom sheet: prefilled editable query, TV season selector,
// auto-search, download rows with busy/sent states, and every qBittorrent state.
import { api } from "../api.js";
import {
  buildPluginPills,
  buildTorrentQuery,
  mapQbtError,
  searchOutcomeState,
} from "../detail.js";
import { formatBytes } from "../format.js";
import { iconElement } from "../icons.js";
import { createBottomSheet } from "./bottom-sheet.js";
import { createChipScroller } from "./chip-scroller.js";
import { createEmptyState } from "./empty-state.js";
import { haptic } from "./haptics.js";
import { createListSkeleton } from "./skeleton.js";
import { showToast } from "./toast.js";

const ERROR_ICONS = {
  unconfigured: "settings",
  "no-plugins": "alert-triangle",
  unreachable: "wifi-off",
  "slots-full": "loader-circle",
  auth: "settings",
  error: "alert-triangle",
};

const RETRYABLE_KINDS = new Set(["unreachable", "slots-full", "error"]);

function siteLabel(siteUrl) {
  const raw = typeof siteUrl === "string" ? siteUrl.trim() : "";
  if (!raw) return "unknown site";
  try {
    const host = new URL(raw).hostname.replace(/^www\./i, "");
    return host || raw;
  } catch {
    return raw;
  }
}

function toValidYear(value) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1870 && value <= 2100) {
    return value;
  }
  if (typeof value === "string" && /^\d{4}$/.test(value.trim())) {
    const n = Number(value.trim());
    if (n >= 1870 && n <= 2100) return n;
  }
  return undefined;
}

function toValidSeason(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 1000) {
    return undefined;
  }
  return n;
}

function normalizeSeasonOptions(seasons, current) {
  const list = [];
  const seen = new Set();
  if (Array.isArray(seasons)) {
    for (const entry of seasons) {
      if (!entry || typeof entry !== "object") continue;
      const number = Number(entry.seasonNumber);
      if (!Number.isFinite(number) || !Number.isInteger(number) || number < 0) {
        continue;
      }
      if (seen.has(number)) continue;
      seen.add(number);
      const name =
        typeof entry.name === "string" && entry.name.trim()
          ? entry.name.trim()
          : `Season ${number}`;
      list.push({ seasonNumber: number, name });
    }
  }
  if (!seen.has(current)) {
    list.push({ seasonNumber: current, name: `Season ${current}` });
  }
  return list.sort((a, b) => a.seasonNumber - b.seasonNumber);
}

export function createTorrentSheet({
  mediaType = "movie",
  title = "",
  year = null,
  season = 1,
  seasons = [],
  signal,
  onDownloaded,
} = {}) {
  const kind = mediaType === "tv" ? "tv" : "movie";
  let currentTitle = String(title ?? "");
  let currentYear = year;
  let currentSeason = Number.isInteger(Number(season)) && Number(season) >= 0
    ? Number(season)
    : 1;
  let seasonOptions = normalizeSeasonOptions(seasons, currentSeason);

  let destroyed = false;
  let generation = 0;
  let searchController = null;
  // R11: single-select plugin pills; null/undefined selection uses the
  // buildPluginPills default (YTS when installed, else All plugins).
  let pluginPills = [];
  let selectedPlugin = null;
  let pluginPillsLoaded = false;

  const sheet = createBottomSheet({
    title: `Torrents — ${currentTitle || "Search"}`,
    snapPoints: ["full"],
    className: "torrent-sheet",
    onClose: handleClose,
  });

  // ---- Sticky search controls --------------------------------------------
  const form = document.createElement("form");
  form.className = "torrent-search";
  form.setAttribute("role", "search");

  const searchRow = document.createElement("div");
  searchRow.className = "torrent-search__row";

  const input = document.createElement("input");
  input.type = "search";
  input.className = "input torrent-search__input";
  input.name = "torrent-query";
  input.placeholder = "Title, year, or S01";
  input.setAttribute("aria-label", "Torrent search query");
  input.setAttribute("enterkeyhint", "search");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("spellcheck", "false");

  const submitButton = document.createElement("button");
  submitButton.type = "submit";
  submitButton.className = "btn btn--primary torrent-search__submit";
  submitButton.textContent = "Search";

  searchRow.append(input, submitButton);
  form.append(searchRow);

  // TV season selector drives the prefilled query.
  let seasonSelect = null;
  if (kind === "tv") {
    const seasonRow = document.createElement("label");
    seasonRow.className = "torrent-season-row";

    const seasonLabel = document.createElement("span");
    seasonLabel.className = "torrent-season-label";
    seasonLabel.textContent = "Season";

    seasonSelect = document.createElement("select");
    seasonSelect.className = "select torrent-season";
    seasonSelect.setAttribute("aria-label", "Season");
    seasonRow.append(seasonLabel, seasonSelect);
    form.append(seasonRow);

    seasonSelect.addEventListener("change", () => {
      const next = toValidSeason(seasonSelect.value);
      if (next === undefined) return;
      currentSeason = next;
      input.value = buildTorrentQuery({
        mediaType: "tv",
        title: currentTitle,
        season: currentSeason,
      });
      haptic(6);
      runSearch(input.value);
    });
  }

  // ---- Plugin pills (R11): scope the search to one qBittorrent plugin ------
  const pluginsRow = document.createElement("div");
  pluginsRow.className = "torrent-plugins";
  pluginsRow.hidden = true;
  form.append(pluginsRow);

  const resultsHost = document.createElement("div");
  resultsHost.className = "torrent-results";

  const fragment = document.createDocumentFragment();
  fragment.append(form, resultsHost);
  sheet.setContent(fragment);

  let latestSeasons = seasons;

  function prefill() {
    return buildTorrentQuery({
      mediaType: kind,
      title: currentTitle,
      year: currentYear,
      season: currentSeason,
    });
  }

  function renderSeasonSelect() {
    if (!seasonSelect) return;
    seasonOptions = normalizeSeasonOptions(latestSeasons, currentSeason);
    seasonSelect.replaceChildren();
    for (const option of seasonOptions) {
      const el = document.createElement("option");
      el.value = String(option.seasonNumber);
      el.textContent = option.name;
      seasonSelect.append(el);
    }
    seasonSelect.value = String(currentSeason);
  }

  // ---- States -------------------------------------------------------------
  function renderSearching(query) {
    const status = document.createElement("div");
    status.className = "torrent-status";
    status.setAttribute("role", "status");

    const text = document.createElement("p");
    text.className = "torrent-status__text";
    text.textContent = `Searching qBittorrent for “${query}”…`;

    const hint = document.createElement("p");
    hint.className = "torrent-status__hint text-muted";
    hint.textContent = "This can take up to 15 seconds.";

    status.append(text, hint, createListSkeleton(4));
    resultsHost.replaceChildren(status);
  }

  function renderEmpty(mapped, { partial = false, totalRaw = 0, query = "" } = {}) {
    const state = document.createElement("div");
    state.className = "torrent-state";
    let description;
    if (partial) {
      description =
        "The qBittorrent search timed out before any results arrived. Try again or edit the query above.";
    } else if (totalRaw > 0) {
      description = `qBittorrent returned ${totalRaw} result${totalRaw === 1 ? "" : "s"}, but none matched this title closely enough. Try editing the search above.`;
    } else {
      description = `Nothing matched “${query}” after title filtering. Try editing the search above.`;
    }
    state.append(
      createEmptyState({
        iconName: "search",
        heading: "No matches found",
        description,
      }),
    );
    resultsHost.replaceChildren(state);
  }

  function renderError(mapped, query) {
    const state = document.createElement("div");
    state.className = "torrent-state";
    state.append(
      createEmptyState({
        iconName: ERROR_ICONS[mapped.kind] ?? "alert-triangle",
        heading: mapped.title,
        description: mapped.message,
        link: mapped.link,
      }),
    );
    if (RETRYABLE_KINDS.has(mapped.kind)) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--sm";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => {
        haptic(6);
        runSearch(input.value || query);
      });
      state.append(retry);
    }
    resultsHost.replaceChildren(state);
  }

  async function handleDownload(row, button) {
    if (destroyed || button.disabled) return;
    haptic(8);

    button.disabled = true;
    button.classList.add("is-busy");
    button.setAttribute("aria-busy", "true");
    button.replaceChildren();
    const busyLabel = document.createElement("span");
    busyLabel.textContent = "Sending…";
    button.append(busyLabel);

    const payload = { fileUrl: row.fileUrl };
    if (typeof row.pluginName === "string" && row.pluginName.trim() !== "") {
      payload.pluginName = row.pluginName.trim();
    }

    try {
      await api.qbtDownload(payload, { signal: signal ?? undefined });
      if (destroyed) return;
      button.classList.remove("is-busy");
      button.classList.add("is-sent");
      button.removeAttribute("aria-busy");
      button.replaceChildren();
      const sentLabel = document.createElement("span");
      sentLabel.textContent = "Sent ✓";
      button.append(sentLabel);
      const rowEl = button.closest(".torrent-result");
      if (rowEl) rowEl.classList.add("is-sent");
      haptic(8);
      showToast("Sent to qBittorrent", { type: "success" });
      if (typeof onDownloaded === "function") {
        try {
          onDownloaded(row);
        } catch {
          // Non-critical callback.
        }
      }
    } catch (err) {
      if (destroyed) return;
      button.disabled = false;
      button.classList.remove("is-busy");
      button.removeAttribute("aria-busy");
      button.replaceChildren();
      const iconNode = iconElement("download", { size: 18 });
      if (iconNode) button.append(iconNode);
      const label = document.createElement("span");
      label.textContent = "Download";
      button.append(label);
      showToast(err?.message || "Could not send the torrent to qBittorrent.", {
        type: "error",
      });
    }
  }

  function createResultRow(row) {
    const article = document.createElement("article");
    article.className = "torrent-result";

    const name = document.createElement("p");
    name.className = "torrent-result__name";
    name.textContent = row.fileName || "Unnamed torrent";
    name.title = row.fileName || "";

    const meta = document.createElement("div");
    meta.className = "torrent-result__meta";

    const size = document.createElement("span");
    size.className = "torrent-meta__item";
    size.textContent = formatBytes(row.sizeBytes);

    const seeders = document.createElement("span");
    seeders.className = "torrent-meta__item torrent-meta__seeders";
    const seederCount = Number.isFinite(Number(row.seeders))
      ? Math.max(0, Math.trunc(Number(row.seeders)))
      : 0;
    const seedDot = document.createElement("span");
    seedDot.className = "metric-dot metric-dot--seed";
    seedDot.setAttribute("aria-hidden", "true");
    seeders.append(seedDot, document.createTextNode(`${seederCount}`));
    seeders.setAttribute("aria-label", `${seederCount} seeders`);

    const leechers = document.createElement("span");
    leechers.className = "torrent-meta__item torrent-meta__leechers";
    const leecherCount = Number.isFinite(Number(row.leechers))
      ? Math.max(0, Math.trunc(Number(row.leechers)))
      : 0;
    const leechDot = document.createElement("span");
    leechDot.className = "metric-dot metric-dot--leech";
    leechDot.setAttribute("aria-hidden", "true");
    leechers.append(leechDot, document.createTextNode(`${leecherCount}`));
    leechers.setAttribute("aria-label", `${leecherCount} leechers`);

    const site = document.createElement("span");
    site.className = "torrent-meta__item torrent-meta__site";
    site.textContent = siteLabel(row.siteUrl);

    meta.append(size, seeders, leechers, site);

    const download = document.createElement("button");
    download.type = "button";
    download.className = "btn btn--primary torrent-result__download";
    download.setAttribute("aria-label", `Download ${row.fileName || "torrent"}`);
    const iconNode = iconElement("download", { size: 18 });
    if (iconNode) download.append(iconNode);
    const label = document.createElement("span");
    label.textContent = "Download";
    download.append(label);
    download.addEventListener("click", () => {
      void handleDownload(row, download);
    });

    article.append(name, meta, download);
    return article;
  }

  function renderResults(results, { partial = false } = {}) {
    const fragment = document.createDocumentFragment();
    if (partial) {
      const notice = document.createElement("p");
      notice.className = "torrent-partial";
      notice.setAttribute("role", "status");
      notice.textContent =
        "Partial results — the qBittorrent search timed out after 15 s; showing what arrived.";
      fragment.append(notice);
    }
    for (const row of results) {
      fragment.append(createResultRow(row));
    }
    resultsHost.replaceChildren(fragment);
  }

  // ---- Search lifecycle ---------------------------------------------------
  function renderPills() {
    const pills = pluginPills;
    if (!Array.isArray(pills) || pills.length <= 1) {
      pluginsRow.hidden = true;
      pluginsRow.replaceChildren();
      return;
    }
    pluginsRow.hidden = false;
    const scroller = createChipScroller({
      items: pills.map((pill) => ({ value: pill.key, label: pill.label })),
      value: selectedPlugin,
      label: "Search plugin",
      className: "torrent-plugins__scroller",
      onChange(next) {
        if (destroyed || next === selectedPlugin) return;
        selectedPlugin = next;
        haptic(6);
        void runSearch(input.value);
      },
    });
    pluginsRow.replaceChildren(scroller.element);
  }

  async function loadPluginPills() {
    if (destroyed) return;
    try {
      const data = await api.qbtPlugins({ signal: signal ?? undefined });
      if (destroyed) return;
      pluginPills = buildPluginPills(
        Array.isArray(data?.plugins) ? data.plugins : [],
        selectedPlugin ?? undefined,
      );
      const selected = pluginPills.find((pill) => pill.selected);
      selectedPlugin = selected ? selected.key : "all";
      pluginPillsLoaded = true;
    } catch (err) {
      if (destroyed) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      pluginPills = [];
      // Unconfigured/unreachable qBittorrent: the search itself surfaces
      // those states, so the pill row just stays hidden.
    }
    renderPills();
  }

  async function runSearch(rawQuery) {
    if (destroyed) return;
    const query = String(rawQuery ?? "").trim();
    if (!query) {
      input.focus();
      renderError(
        {
          kind: "error",
          title: "Enter a search",
          message: "Type a title, year, or season to search qBittorrent.",
          link: null,
        },
        query,
      );
      return;
    }

    if (searchController) searchController.abort();
    searchController = new AbortController();
    const controller = searchController;
    const myGen = ++generation;

    resultsHost.setAttribute("aria-busy", "true");
    renderSearching(query);

    const payload = {
      query,
      matchTitle: currentTitle || query,
    };
    if (typeof selectedPlugin === "string" && selectedPlugin !== "all") {
      payload.plugin = selectedPlugin;
    }
    if (kind === "movie") {
      const validYear = toValidYear(currentYear);
      if (validYear !== undefined) payload.year = validYear;
    } else {
      const validSeason = toValidSeason(currentSeason);
      if (validSeason !== undefined) payload.season = validSeason;
    }

    try {
      const response = await api.qbtSearch(payload, {
        signal: controller.signal,
      });
      if (destroyed || myGen !== generation) return;
      const results = Array.isArray(response?.results) ? response.results : [];
      const partial = response?.partial === true;
      const outcome = searchOutcomeState({ results, partial });
      if (outcome === "empty") {
        renderEmpty(null, {
          partial,
          totalRaw: Number(response?.totalRaw) || 0,
          query,
        });
      } else {
        renderResults(results, { partial: outcome === "partial" });
      }
    } catch (err) {
      if (destroyed || myGen !== generation) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      renderError(mapQbtError(err), query);
    } finally {
      if (myGen === generation) {
        resultsHost.removeAttribute("aria-busy");
      }
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    haptic(6);
    void runSearch(input.value);
  });

  // ---- Sheet lifecycle ----------------------------------------------------
  let pageSignal = signal ?? null;
  function onPageAbort() {
    destroy();
  }
  if (pageSignal) {
    if (pageSignal.aborted) destroyed = true;
    else pageSignal.addEventListener("abort", onPageAbort, { once: true });
  }

  function handleClose() {
    generation += 1;
    if (searchController) {
      searchController.abort();
      searchController = null;
    }
    resultsHost.removeAttribute("aria-busy");
  }

  function open(options = {}) {
    if (destroyed) return;
    if (options.title !== undefined) currentTitle = String(options.title ?? "");
    if (options.year !== undefined) currentYear = options.year;
    if (options.seasons !== undefined) latestSeasons = options.seasons;
    if (options.season !== undefined) {
      const next = toValidSeason(options.season);
      if (next !== undefined) currentSeason = next;
    }
    sheet.setTitle(`Torrents — ${currentTitle || "Search"}`);
    renderSeasonSelect();
    input.value = prefill();
    sheet.open();
    if (pluginPillsLoaded) {
      void runSearch(input.value);
    } else {
      // Pills first so the default (YTS when installed, else All plugins)
      // scopes the very first search (R11.1).
      void loadPluginPills().then(() => {
        if (!destroyed) void runSearch(input.value);
      });
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    generation += 1;
    if (searchController) {
      searchController.abort();
      searchController = null;
    }
    if (pageSignal) pageSignal.removeEventListener("abort", onPageAbort);
    pageSignal = null;
    sheet.destroy();
  }

  renderSeasonSelect();
  input.value = prefill();

  return {
    element: sheet.element,
    open,
    close: () => sheet.close(),
    runSearch,
    getState: () => ({ title: currentTitle, season: currentSeason }),
    destroy,
  };
}
