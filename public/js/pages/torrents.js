// Torrents page: live qBittorrent transfers, speed cards, state filter,
// 3s polling while visible, pause/resume, and plugin diagnostics/install.
import { api } from "../api.js";
import { formatBytes } from "../format.js";
import { iconElement } from "../icons.js";
import { mapQbtError } from "../detail.js";
import { createSegmented } from "../components/segmented.js";
import { createEmptyState } from "../components/empty-state.js";
import { createListSkeleton } from "../components/skeleton.js";
import { haptic } from "../components/haptics.js";
import { showToast } from "../components/toast.js";
import { createBottomSheet } from "../components/bottom-sheet.js";
import { createTorrentDetailSheet } from "../components/torrent-detail-sheet.js";
import { reconcileTorrentKeys } from "../ux.js";
import { validateDirectAddUrl } from "../torrents-meta.js";

// ---- Pure helpers (DOM-free, property-tested by pages.test.ts) -------------

export const TORRENT_FILTERS = Object.freeze([
  { key: "all", label: "All" },
  { key: "downloading", label: "Downloading" },
  { key: "seeding", label: "Seeding" },
  { key: "completed", label: "Completed" },
  { key: "stopped", label: "Stopped" },
]);

/** Page-level tabs: transfers live on Torrents, plugin tooling on Plugins. */
export const TORRENT_TABS = Object.freeze([
  { key: "torrents", label: "Torrents" },
  { key: "plugins", label: "Plugins" },
]);

/** Every section the Torrents page can show, across all tabs. */
export const TORRENT_PAGE_SECTIONS = Object.freeze([
  "stats",
  "filter",
  "list",
  "plugins",
]);

/**
 * Sections visible for a tab of the Torrents page. Unknown keys fall back to
 * the Torrents tab. Pure — property-tested by pages.test.ts (CP24).
 */
export function sectionsForTab(tabKey) {
  const known = TORRENT_TABS.some((tab) => tab.key === tabKey);
  const key = known ? tabKey : "torrents";
  return key === "plugins" ? ["plugins"] : ["stats", "filter", "list"];
}

const DOWNLOADING_STATES = new Set([
  "downloading",
  "metadl",
  "forcedmetadl",
  "queueddl",
  "stalleddl",
  "checkingdl",
  "forceddl",
  "allocating",
  "checkingresumedata",
  "moving",
]);

const SEEDING_STATES = new Set(["uploading", "forcedup"]);

const COMPLETED_STATES = new Set([
  "queuedup",
  "stalledup",
  "checkingup",
  "completed",
]);

const FILTER_KEYS = new Set(["downloading", "seeding", "completed", "stopped"]);

function normalizedState(state) {
  return typeof state === "string" ? state.trim().toLowerCase() : "";
}

/** Partition any qBittorrent state string into one filter bucket. */
export function classifyTorrentState(state) {
  const s = normalizedState(state);
  if (!s) return "stopped";
  // qBittorrent 4.x reports pausedDL/pausedUP; 5.x renamed them to
  // stoppedDL/stoppedUP (verified live on qBittorrent 5.3.1).
  if (
    s.startsWith("paused") ||
    s.startsWith("stopped") ||
    s === "error" ||
    s === "missingfiles"
  ) {
    return "stopped";
  }
  if (DOWNLOADING_STATES.has(s)) return "downloading";
  if (SEEDING_STATES.has(s)) return "seeding";
  if (COMPLETED_STATES.has(s)) return "completed";
  return "stopped";
}

/** Filter torrent rows by the active segmented filter key. */
export function filterTorrents(torrents, filterKey) {
  const rows = Array.isArray(torrents) ? torrents : [];
  if (filterKey === "all" || !FILTER_KEYS.has(filterKey)) return [...rows];
  return rows.filter((row) => classifyTorrentState(row?.state) === filterKey);
}

/** Format bytes/second as a deterministic speed string. */
export function formatSpeed(bytesPerSecond) {
  const n = Number(bytesPerSecond);
  if (!Number.isFinite(n) || n <= 0) return "0 B/s";
  return `${formatBytes(n)}/s`;
}

/** Format a 0..1 progress fraction as a clamped integer percent. */
export function formatProgress(progress) {
  const n = Number(progress);
  if (!Number.isFinite(n)) return "0%";
  const clamped = Math.min(1, Math.max(0, n));
  return `${Math.round(clamped * 100)}%`;
}

/** Format qBittorrent ETA seconds (`8640000` means infinite). */
export function formatEta(seconds) {
  if (seconds === null || seconds === undefined) return "∞";
  const n = Number(seconds);
  if (!Number.isFinite(n) || n >= 8640000) return "∞";
  if (n <= 0) return "Done";
  const total = Math.floor(n);
  if (total < 60) return `${total}s`;
  if (total < 3600) {
    const minutes = Math.floor(total / 60);
    const secs = total % 60;
    return `${minutes}m ${secs}s`;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

const STATE_LABELS = {
  downloading: "Downloading",
  metadl: "Downloading",
  forcedmetadl: "Downloading",
  forceddl: "Downloading",
  queueddl: "Queued",
  queuedup: "Queued",
  stalleddl: "Stalled",
  stalledup: "Seeding",
  checkingdl: "Checking",
  checkingup: "Checking",
  checkingresumedata: "Checking",
  allocating: "Allocating",
  moving: "Moving",
  uploading: "Seeding",
  forcedup: "Seeding",
  pauseddl: "Paused",
  pausedup: "Paused",
  // qBittorrent 5.x renamed the paused states to stoppedDL/stoppedUP
  // (normalized to lowercase here); shown as Paused like the 4.x names.
  stoppeddl: "Paused",
  stoppedup: "Paused",
  error: "Error",
  missingfiles: "Missing files",
  completed: "Completed",
};

/** Human-readable label for a qBittorrent state. */
export function torrentStateLabel(state) {
  const s = normalizedState(state);
  if (!s) return "Unknown";
  return STATE_LABELS[s] ?? "Unknown";
}

/** Next qBittorrent action for a torrent state. */
export function torrentActionForState(state) {
  const s = normalizedState(state);
  // 4.x paused* and 5.x stopped* states are resumable.
  return s.startsWith("paused") || s.startsWith("stopped") ? "resume" : "pause";
}

// ---- Page implementation ---------------------------------------------------

const POLL_INTERVAL_MS = 3000;

function createStatCard({ label, value, detail, kind }) {
  const card = document.createElement("div");
  card.className = `stat-card stat-card--${kind}`;

  const labelEl = document.createElement("span");
  labelEl.className = "stat-card__label";
  const symbol = document.createElement("span");
  symbol.className = "stat-card__arrow";
  symbol.setAttribute("aria-hidden", "true");
  symbol.textContent = kind === "download" ? "↓" : "↑";
  labelEl.append(symbol, document.createTextNode(label));

  const valueEl = document.createElement("p");
  valueEl.className = "stat-card__value";
  valueEl.textContent = value;

  card.append(labelEl, valueEl);
  if (detail) {
    const detailEl = document.createElement("p");
    detailEl.className = "stat-card__detail text-muted";
    detailEl.textContent = detail;
    card.append(detailEl);
  }
  return { card, valueEl };
}

function pluginUrlValid(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return false;
  try {
    const url = new URL(trimmed);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function createTorrentsPage({ signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--torrents";

  let destroyed = false;
  let viewGeneration = 0;
  let inFlight = false;
  let pollTimer = null;
  let filterKey = "all";
  let torrents = [];
  let transfer = { downloadSpeed: 0, uploadSpeed: 0, freeSpace: null, altSpeedEnabled: false };
  let hasLoaded = false;
  let altSpeedBusy = false;
  let pluginsData = null;
  let pluginsError = null;
  let qbtVersion = "";
  let lastError = null;
  const cardEntries = new Map();

  // ---- Header row (refresh + add + polling hint) -------------------------
  const head = document.createElement("div");
  head.className = "torrents-head";

  const headActions = document.createElement("div");
  headActions.className = "torrents-head__actions";

  const refreshButton = document.createElement("button");
  refreshButton.type = "button";
  refreshButton.className = "btn btn--sm torrents-refresh";
  refreshButton.setAttribute("aria-label", "Refresh torrents");
  const refreshIcon = iconElement("refresh-cw", { size: 16 });
  if (refreshIcon) refreshButton.append(refreshIcon);
  const refreshLabel = document.createElement("span");
  refreshLabel.textContent = "Refresh";
  refreshButton.append(refreshLabel);

  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.className = "btn btn--sm btn--primary torrents-add-btn";
  const addIcon = iconElement("plus", { size: 16 });
  if (addIcon) addButton.append(addIcon);
  addButton.append(document.createTextNode("Add"));

  headActions.append(refreshButton, addButton);

  const pollHint = document.createElement("span");
  pollHint.className = "torrents-poll-hint text-muted";
  pollHint.textContent = "Updates every 3 s while visible";

  head.append(headActions, pollHint);

  // ---- Bulk controls & Turtle Mode ----------------------------------------
  const controlsBar = document.createElement("div");
  controlsBar.className = "torrents-controls";

  const pauseAllBtn = document.createElement("button");
  pauseAllBtn.type = "button";
  pauseAllBtn.className = "btn btn--sm btn--ghost";
  pauseAllBtn.textContent = "Pause all";

  const resumeAllBtn = document.createElement("button");
  resumeAllBtn.type = "button";
  resumeAllBtn.className = "btn btn--sm btn--ghost";
  resumeAllBtn.textContent = "Resume all";

  const turtleBtn = document.createElement("button");
  turtleBtn.type = "button";
  turtleBtn.className = "btn btn--sm btn--ghost torrents-turtle-btn";
  turtleBtn.setAttribute("aria-pressed", "false");
  const turtleIcon = iconElement("gauge", { size: 16 });
  if (turtleIcon) turtleBtn.append(turtleIcon);
  const turtleLabel = document.createElement("span");
  turtleLabel.textContent = "Turtle";
  turtleBtn.append(turtleLabel);

  controlsBar.append(pauseAllBtn, resumeAllBtn, turtleBtn);

  function paintTurtle() {
    const enabled = Boolean(transfer?.altSpeedEnabled);
    turtleBtn.setAttribute("aria-pressed", String(enabled));
    turtleBtn.classList.toggle("is-active", enabled);
    turtleLabel.textContent = enabled ? "Turtle: On" : "Turtle: Off";
  }

  // ---- Direct add bottom sheet --------------------------------------------
  const addSheet = createBottomSheet({
    title: "Add Torrent",
    snapPoints: ["full"],
    className: "torrent-add-sheet",
  });
  const addForm = document.createElement("form");
  addForm.className = "torrent-add-form";
  addForm.noValidate = true;

  const addUrlLabel = document.createElement("label");
  addUrlLabel.className = "discover-section";
  const addUrlSpan = document.createElement("span");
  addUrlSpan.className = "discover-label";
  addUrlSpan.textContent = "Magnet link or .torrent URL";
  const addUrlInput = document.createElement("input");
  addUrlInput.type = "text";
  addUrlInput.className = "input";
  addUrlInput.placeholder = "magnet:?xt=urn:btih:… or https://…";
  addUrlInput.setAttribute("autocomplete", "off");
  addUrlInput.setAttribute("autocapitalize", "off");
  addUrlInput.setAttribute("spellcheck", "false");
  addUrlLabel.append(addUrlSpan, addUrlInput);

  const addSaveLabel = document.createElement("label");
  addSaveLabel.className = "discover-section";
  const addSaveSpan = document.createElement("span");
  addSaveSpan.className = "discover-label";
  addSaveSpan.textContent = "Category (optional)";
  const addCategoryInput = document.createElement("input");
  addCategoryInput.type = "text";
  addCategoryInput.className = "input";
  addCategoryInput.placeholder = "Movies or TV";
  addSaveLabel.append(addSaveSpan, addCategoryInput);

  const addError = document.createElement("p");
  addError.className = "settings-field__error";
  addError.setAttribute("role", "alert");
  addError.hidden = true;

  const addSubmit = document.createElement("button");
  addSubmit.type = "submit";
  addSubmit.className = "btn btn--primary torrent-add-submit";
  addSubmit.textContent = "Add to qBittorrent";

  addForm.append(addUrlLabel, addSaveLabel, addError, addSubmit);
  addSheet.setContent(addForm);

  addButton.addEventListener("click", () => {
    haptic(6);
    addError.hidden = true;
    addError.textContent = "";
    addSheet.open();
  });

  addForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (destroyed || addSubmit.disabled) return;
    const check = validateDirectAddUrl(addUrlInput.value);
    if (!check.ok) {
      addError.textContent = check.error;
      addError.hidden = false;
      addUrlInput.focus();
      return;
    }
    addError.hidden = true;
    addSubmit.disabled = true;
    addSubmit.textContent = "Adding…";
    try {
      const payload = { url: check.value };
      const cat = addCategoryInput.value.trim();
      if (cat) payload.category = cat;
      await api.qbtAdd(payload, { signal: signal ?? undefined });
      if (destroyed) return;
      addUrlInput.value = "";
      addCategoryInput.value = "";
      addSheet.close();
      haptic(8);
      showToast("Added to qBittorrent", { type: "success" });
      void loadTorrents({ initial: false });
    } catch (err) {
      if (destroyed) return;
      addError.textContent = err?.message || "Could not add torrent.";
      addError.hidden = false;
    } finally {
      addSubmit.disabled = false;
      addSubmit.textContent = "Add to qBittorrent";
    }
  });

  // ---- Torrent detail bottom sheet ----------------------------------------
  const detailSheet = createTorrentDetailSheet({
    signal,
    formatEta,
    onDeleted(hash) {
      torrents = torrents.filter((row) => row.hash !== hash);
      renderList({ preserveFocus: false });
    },
  });

  async function runBulk(action, button) {
    if (destroyed || button.disabled) return;
    haptic(6);
    button.disabled = true;
    try {
      await api.qbtBulkAction(action, { signal: signal ?? undefined });
      if (destroyed) return;
      showToast(action === "pause" ? "All torrents paused" : "All torrents resumed", {
        type: "success",
      });
      void loadTorrents({ initial: false });
    } catch (err) {
      if (destroyed) return;
      showToast(err?.message || "Could not update all torrents", {
        type: "error",
      });
    } finally {
      button.disabled = false;
    }
  }

  pauseAllBtn.addEventListener("click", () => void runBulk("pause", pauseAllBtn));
  resumeAllBtn.addEventListener("click", () => void runBulk("resume", resumeAllBtn));

  turtleBtn.addEventListener("click", async () => {
    if (destroyed || altSpeedBusy) return;
    const prev = Boolean(transfer?.altSpeedEnabled);
    const next = !prev;
    altSpeedBusy = true;
    turtleBtn.disabled = true;
    transfer = { ...transfer, altSpeedEnabled: next };
    paintTurtle();
    haptic(6);
    try {
      await api.qbtSetSpeedMode(next, { signal: signal ?? undefined });
      if (destroyed) return;
      showToast(next ? "Turtle Mode enabled" : "Turtle Mode disabled", {
        type: "success",
      });
    } catch (err) {
      if (destroyed) return;
      transfer = { ...transfer, altSpeedEnabled: prev };
      paintTurtle();
      showToast(err?.message || "Could not toggle Turtle Mode", {
        type: "error",
      });
    } finally {
      altSpeedBusy = false;
      turtleBtn.disabled = false;
    }
  });

  // ---- Speed stat cards ---------------------------------------------------
  const stats = document.createElement("div");
  stats.className = "torrents-stats";
  const downloadCard = createStatCard({
    label: "Download",
    value: "—",
    detail: "",
    kind: "download",
  });
  const uploadCard = createStatCard({
    label: "Upload",
    value: "—",
    detail: "",
    kind: "upload",
  });
  stats.append(downloadCard.card, uploadCard.card);

  // ---- Filter -------------------------------------------------------------
  const filterWrap = document.createElement("div");
  filterWrap.className = "torrents-filter";
  const segmented = createSegmented({
    options: TORRENT_FILTERS.map((item) => ({
      value: item.key,
      label: item.label,
    })),
    value: filterKey,
    label: "Torrent state filter",
    className: "torrents-segmented",
    onChange(next) {
      filterKey = next;
      renderList({ preserveFocus: false });
    },
  });
  filterWrap.append(segmented.element);

  // ---- Stale poll banner (non-destructive on transient errors) ------------
  const staleBanner = document.createElement("div");
  staleBanner.className = "torrents-stale-banner";
  staleBanner.setAttribute("role", "status");
  staleBanner.hidden = true;
  const staleText = document.createElement("span");
  staleText.className = "torrents-stale-banner__text";
  const staleRetry = document.createElement("button");
  staleRetry.type = "button";
  staleRetry.className = "btn btn--sm";
  staleRetry.textContent = "Retry";
  staleRetry.addEventListener("click", () => {
    haptic(6);
    void loadTorrents({ initial: false });
  });
  staleBanner.append(staleText, staleRetry);

  // ---- Torrent list -------------------------------------------------------
  const listHost = document.createElement("div");
  listHost.className = "torrent-list";

  // ---- Plugin diagnostics card -------------------------------------------
  const pluginCard = document.createElement("section");
  pluginCard.className = "plugin-card";
  pluginCard.setAttribute("aria-label", "Search plugins");

  const pluginTitle = document.createElement("h3");
  pluginTitle.className = "plugin-card__title";
  pluginTitle.textContent = "Search plugins";

  const pluginSummary = document.createElement("div");
  pluginSummary.className = "plugin-card__summary";
  pluginSummary.textContent = "Checking search plugins…";

  const pluginList = document.createElement("ul");
  pluginList.className = "plugin-list";

  const pluginHint = document.createElement("p");
  pluginHint.className = "plugin-card__hint text-muted";
  pluginHint.textContent =
    "qBittorrent search needs Python on the host and at least one enabled search plugin. Homedroid's qBittorrent module ships neither — install Python in the Homedroid Alpine environment, then install a search plugin here or in the qBittorrent Web UI.";

  const installForm = document.createElement("form");
  installForm.className = "plugin-install";
  installForm.setAttribute("novalidate", "");

  const installLabel = document.createElement("label");
  installLabel.className = "plugin-install__label";
  installLabel.setAttribute("for", "plugin-install-url");
  installLabel.textContent = "Install a search plugin from a URL";

  const installRow = document.createElement("div");
  installRow.className = "plugin-install__row";

  const installInput = document.createElement("input");
  installInput.type = "url";
  installInput.id = "plugin-install-url";
  installInput.name = "pluginUrl";
  installInput.className = "input plugin-install__input";
  installInput.placeholder = "https://…/plugin.py";
  installInput.autocomplete = "off";
  installInput.autocapitalize = "off";
  installInput.spellcheck = false;
  installInput.setAttribute("inputmode", "url");

  const installButton = document.createElement("button");
  installButton.type = "submit";
  installButton.className = "btn btn--sm plugin-install__submit";
  installButton.textContent = "Install";

  installRow.append(installInput, installButton);
  installForm.append(installLabel, installRow);

  pluginCard.append(pluginTitle, pluginSummary, pluginList, pluginHint, installForm);

  // ---- Page tabs: Torrents / Plugins ----------------------------------------
  let tabKey = "torrents";

  const tabWrap = document.createElement("div");
  tabWrap.className = "torrents-tabs";
  const tabSegmented = createSegmented({
    options: TORRENT_TABS.map((tab) => ({ value: tab.key, label: tab.label })),
    value: tabKey,
    label: "Torrents page sections",
    className: "torrents-segmented torrents-tabs__segmented",
    onChange(next) {
      tabKey = next;
      applyTab();
      if (next === "plugins") void loadPlugins();
    },
  });
  tabWrap.append(tabSegmented.element);

  const sectionEls = {
    stats,
    filter: filterWrap,
    list: listHost,
    plugins: pluginCard,
  };

  function applyTab() {
    const visible = new Set(sectionsForTab(tabKey));
    for (const [name, el] of Object.entries(sectionEls)) {
      el.hidden = !visible.has(name);
    }
    head.hidden = tabKey === "plugins";
    controlsBar.hidden = tabKey === "plugins";
    staleBanner.hidden = tabKey === "plugins" || !(lastError && hasLoaded && torrents.length > 0);
  }
  applyTab();

  section.append(head, tabWrap, controlsBar, staleBanner, stats, filterWrap, listHost, pluginCard);

  // ---- Rendering ----------------------------------------------------------

  function updateStats() {
    paintTurtle();
    downloadCard.valueEl.textContent = formatSpeed(transfer?.downloadSpeed ?? 0);
    uploadCard.valueEl.textContent = formatSpeed(transfer?.uploadSpeed ?? 0);
    const free = transfer?.freeSpace;
    downloadCard.card.querySelector(".stat-card__detail")?.remove();
    uploadCard.card.querySelector(".stat-card__detail")?.remove();
    if (typeof free === "number" && Number.isFinite(free) && free >= 0) {
      const detail = document.createElement("p");
      detail.className = "stat-card__detail text-muted";
      detail.textContent = `${formatBytes(free)} free`;
      uploadCard.card.append(detail);
    }
  }

  function renderSkeleton() {
    listHost.replaceChildren(createListSkeleton(3));
  }

  function renderList({ preserveFocus = false } = {}) {
    let focusKey = null;
    if (preserveFocus) {
      const active = document.activeElement;
      if (active && listHost.contains(active)) {
        focusKey = active.dataset?.focusKey ?? null;
      }
    }

    if (lastError && !(hasLoaded && torrents.length > 0)) {
      cardEntries.clear();
      staleBanner.hidden = true;
      const mapped = mapQbtError(lastError);
      const wrap = document.createElement("div");
      wrap.className = "torrents-state";
      wrap.append(
        createEmptyState({
          iconName:
            mapped.kind === "unconfigured" || mapped.kind === "no-plugins"
              ? "settings"
              : "wifi-off",
          heading: mapped.title,
          description: mapped.message,
          link: mapped.link,
        }),
      );
      if (["unreachable", "slots-full", "error"].includes(mapped.kind)) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "btn btn--sm";
        retry.textContent = "Try again";
        retry.addEventListener("click", () => {
          haptic(6);
          void loadTorrents({ initial: false });
        });
        wrap.append(retry);
      }
      listHost.replaceChildren(wrap);
      return;
    }

    if (lastError && hasLoaded && torrents.length > 0) {
      const mapped = mapQbtError(lastError);
      staleText.textContent = `${mapped.title} — showing last update.`;
      staleBanner.hidden = tabKey === "plugins";
    } else {
      staleBanner.hidden = true;
    }

    if (!hasLoaded) {
      renderSkeleton();
      return;
    }

    const visible = filterTorrents(torrents, filterKey);
    if (visible.length === 0) {
      cardEntries.clear();
      const wrap = document.createElement("div");
      wrap.className = "torrents-state";
      const filterLabel =
        TORRENT_FILTERS.find((item) => item.key === filterKey)?.label ?? filterKey;
      wrap.append(
        createEmptyState({
          iconName: torrents.length === 0 ? "download" : "search",
          heading:
            torrents.length === 0
              ? "No torrents yet"
              : `No ${filterLabel.toLowerCase()} torrents`,
          description:
            torrents.length === 0
              ? "Send a torrent from a movie or TV show's Find Torrents sheet and it will show up here."
              : "Try another filter or refresh to check for changes.",
        }),
      );
      listHost.replaceChildren(wrap);
      return;
    }

    // Reconcile cards in-place by hash so progress bars animate smoothly.
    const keyedRows = visible.filter(
      (row) => typeof row?.hash === "string" && row.hash.length > 0,
    );
    const canReconcile = keyedRows.length === visible.length;
    if (!canReconcile) {
      cardEntries.clear();
      const fragment = document.createDocumentFragment();
      for (const row of visible) {
        fragment.append(createTorrentCard(row).card);
      }
      listHost.replaceChildren(fragment);
      return;
    }

    const diff = reconcileTorrentKeys([...cardEntries.keys()], keyedRows);
    const rowByHash = new Map(keyedRows.map((row) => [row.hash, row]));

    // If listHost previously held skeleton/empty state, clear non-card nodes.
    for (const child of [...listHost.children]) {
      if (!child.classList.contains("torrent-card")) child.remove();
    }

    for (const hash of diff.removed) {
      const entry = cardEntries.get(hash);
      if (entry) entry.card.remove();
      cardEntries.delete(hash);
    }

    for (const hash of diff.added) {
      const row = rowByHash.get(hash);
      if (row) cardEntries.set(hash, createTorrentCard(row));
    }

    for (const hash of diff.updated) {
      const entry = cardEntries.get(hash);
      const row = rowByHash.get(hash);
      if (entry && row) updateTorrentCard(entry, row);
    }

    // Ensure DOM order matches diff.order without unnecessary moves.
    let cursor = listHost.firstElementChild;
    for (const hash of diff.order) {
      const entry = cardEntries.get(hash);
      if (!entry) continue;
      if (entry.card === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        listHost.insertBefore(entry.card, cursor);
      }
    }

    if (focusKey) {
      const target = listHost.querySelector(
        `[data-focus-key="${CSS.escape(focusKey)}"]`,
      );
      if (target instanceof HTMLElement) target.focus();
    }
  }

  function buildMetaFragment(row, progress) {
    const frag = document.createDocumentFragment();
    const progressText = document.createElement("span");
    progressText.className = "torrent-card__progress-text";
    progressText.textContent = formatProgress(progress);
    const size = document.createElement("span");
    size.textContent = formatBytes(row?.size);
    const seeds = document.createElement("span");
    seeds.className = "torrent-meta__inline";
    const seedDot = document.createElement("span");
    seedDot.className = "metric-dot metric-dot--seed";
    seedDot.setAttribute("aria-hidden", "true");
    seeds.append(seedDot, document.createTextNode(`${Number(row?.seeds) || 0} seeds`));
    const peers = document.createElement("span");
    peers.className = "torrent-meta__inline";
    const peerDot = document.createElement("span");
    peerDot.className = "metric-dot metric-dot--leech";
    peerDot.setAttribute("aria-hidden", "true");
    peers.append(peerDot, document.createTextNode(`${Number(row?.peers) || 0} peers`));
    frag.append(progressText, size, seeds, peers);
    if (Number(row?.dlspeed) > 0) {
      const down = document.createElement("span");
      down.className = "torrent-card__speed torrent-card__speed--down";
      down.textContent = `↓ ${formatSpeed(row.dlspeed)}`;
      frag.append(down);
    }
    if (Number(row?.upspeed) > 0) {
      const up = document.createElement("span");
      up.className = "torrent-card__speed torrent-card__speed--up";
      up.textContent = `↑ ${formatSpeed(row.upspeed)}`;
      frag.append(up);
    }
    const eta = document.createElement("span");
    eta.textContent = `ETA ${formatEta(row?.eta)}`;
    frag.append(eta);
    return frag;
  }

  function updateTorrentCard(entry, row) {
    entry.row = row;
    const category = classifyTorrentState(row?.state);
    entry.card.dataset.state = category;
    const title = row?.name?.trim() || "Unnamed torrent";
    if (entry.name.textContent !== title) {
      entry.name.textContent = title;
      entry.name.title = row?.name ?? "";
    }
    entry.badge.className = `torrent-state-badge torrent-state-badge--${category}`;
    entry.badge.textContent = torrentStateLabel(row?.state);

    const progress = Math.min(1, Math.max(0, Number(row?.progress) || 0));
    const percent = Math.round(progress * 100);
    entry.progressWrap.setAttribute("aria-label", `Progress for ${title}`);
    entry.progressWrap.setAttribute("aria-valuenow", String(percent));
    entry.bar.style.width = `${percent}%`;

    entry.meta.replaceChildren(buildMetaFragment(row, progress));

    const action = torrentActionForState(row?.state);
    if (entry.action !== action) {
      entry.action = action;
      entry.actionButton.dataset.focusKey = `${row?.hash}:${action}`;
      entry.actionButton.setAttribute(
        "aria-label",
        `${action === "resume" ? "Resume" : "Pause"} ${title}`,
      );
      const actionIcon = iconElement(action === "resume" ? "play" : "pause", {
        size: 20,
      });
      if (actionIcon) entry.actionButton.replaceChildren(actionIcon);
      entry.actionButton.disabled = !row?.hash;
      entry.actionButton.removeAttribute("aria-busy");
    }
  }

  function createTorrentCard(row) {
    const card = document.createElement("article");
    card.className = "torrent-card";

    const top = document.createElement("div");
    top.className = "torrent-card__top";

    const name = document.createElement("h3");
    name.className = "torrent-card__name";

    const badge = document.createElement("span");
    top.append(name, badge);

    const progressWrap = document.createElement("div");
    progressWrap.className = "torrent-progress";
    progressWrap.setAttribute("role", "progressbar");
    progressWrap.setAttribute("aria-valuemin", "0");
    progressWrap.setAttribute("aria-valuemax", "100");
    const bar = document.createElement("div");
    bar.className = "torrent-progress__bar";
    progressWrap.append(bar);

    const meta = document.createElement("div");
    meta.className = "torrent-card__meta";

    const actionButton = document.createElement("button");
    actionButton.type = "button";
    actionButton.className = "icon-button torrent-card__action";

    const entry = {
      card,
      name,
      badge,
      progressWrap,
      bar,
      meta,
      actionButton,
      action: null,
      row,
    };

    actionButton.addEventListener("click", (event) => {
      event.stopPropagation();
      void handleTorrentAction(entry.row, entry.action, actionButton);
    });

    card.classList.add("torrent-card--interactive");
    card.addEventListener("click", (event) => {
      if (event.target?.closest?.("button")) return;
      haptic(6);
      detailSheet.open(entry.row);
    });

    card.append(top, progressWrap, meta, actionButton);
    updateTorrentCard(entry, row);
    return entry;
  }

  function renderPlugins() {
    pluginList.replaceChildren();
    pluginCard.querySelector(".plugin-card__error")?.remove();
    if (pluginsError) {
      const mapped = mapQbtError(pluginsError);
      pluginSummary.textContent = mapped.title;
      pluginSummary.classList.add("is-error");
      const errorText = document.createElement("p");
      errorText.className = "plugin-card__error";
      errorText.textContent = mapped.message;
      pluginCard.insertBefore(errorText, pluginHint);
      return;
    }
    if (!pluginsData) {
      pluginSummary.textContent = "Checking search plugins…";
      pluginSummary.classList.remove("is-error");
      return;
    }
    const { plugins = [], total = 0, enabled = 0 } = pluginsData;
    pluginSummary.classList.remove("is-error");
    const versionText = qbtVersion ? `qBittorrent ${qbtVersion} · ` : "";
    pluginSummary.textContent = `${versionText}${enabled} of ${total} search plugin${total === 1 ? "" : "s"} enabled`;
    for (const plugin of plugins.slice(0, 20)) {
      const item = document.createElement("li");
      item.className = `plugin-item${plugin.enabled ? " is-enabled" : ""}`;
      const dot = document.createElement("span");
      dot.className = "plugin-item__dot";
      dot.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "plugin-item__name";
      label.textContent = plugin.name?.trim() || plugin.url || "Unnamed plugin";
      const status = document.createElement("span");
      status.className = "plugin-item__status text-muted";
      status.textContent = plugin.enabled ? "Enabled" : "Disabled";
      item.append(dot, label, status);
      pluginList.append(item);
    }
    if (total === 0) {
      const none = document.createElement("li");
      none.className = "plugin-item plugin-item--empty text-muted";
      none.textContent = "No search plugins installed.";
      pluginList.append(none);
    }
  }

  async function handleTorrentAction(row, action, button) {
    if (destroyed || button.disabled) return;
    haptic(6);
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      await api.qbtTorrentAction(row.hash, action, {
        signal: signal ?? undefined,
      });
      if (destroyed) return;
      haptic(8);
      showToast(action === "pause" ? "Torrent paused" : "Torrent resumed", {
        type: "success",
        duration: 1800,
      });
      void loadTorrents({ initial: false });
    } catch (err) {
      if (destroyed) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      button.disabled = false;
      button.removeAttribute("aria-busy");
      showToast(err?.message || "Could not update the torrent", {
        type: "error",
      });
    }
  }

  async function loadPlugins() {
    if (destroyed) return;
    try {
      const data = await api.qbtPlugins({ signal: signal ?? undefined });
      if (destroyed) return;
      pluginsData = data;
      pluginsError = null;
    } catch (err) {
      if (destroyed) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      pluginsData = null;
      pluginsError = err;
      qbtVersion = "";
    }
    if (pluginsData) {
      try {
        const check = await api.testService("qbt", {
          signal: signal ?? undefined,
        });
        if (destroyed) return;
        qbtVersion =
          typeof check?.version === "string" && check.version.trim()
            ? check.version.trim()
            : "";
      } catch (err) {
        if (destroyed) return;
        if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
        qbtVersion = "";
      }
    }
    renderPlugins();
  }

  async function loadTorrents({ initial = false } = {}) {
    if (destroyed || inFlight) return;
    inFlight = true;
    refreshButton.disabled = true;
    refreshButton.classList.add("is-busy");
    refreshButton.setAttribute("aria-busy", "true");
    if (initial || !hasLoaded) {
      refreshLabel.textContent = "Loading…";
    }
    try {
      const data = await api.qbtTorrents({ signal: signal ?? undefined });
      if (destroyed) return;
      torrents = Array.isArray(data?.torrents) ? data.torrents : [];
      transfer = data?.transfer ?? { downloadSpeed: 0, uploadSpeed: 0, freeSpace: null };
      lastError = null;
      hasLoaded = true;
      updateStats();
      renderList({ preserveFocus: !initial && hasLoaded });
    } catch (err) {
      if (destroyed) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      lastError = err;
      if (!(hasLoaded && torrents.length > 0)) {
        lastErrorView();
      }
      renderList();
    } finally {
      inFlight = false;
      refreshButton.disabled = false;
      refreshButton.classList.remove("is-busy");
      refreshButton.removeAttribute("aria-busy");
      refreshLabel.textContent = "Refresh";
    }
  }

  function lastErrorView() {
    downloadCard.valueEl.textContent = "—";
    uploadCard.valueEl.textContent = "—";
    downloadCard.card.querySelector(".stat-card__detail")?.remove();
    uploadCard.card.querySelector(".stat-card__detail")?.remove();
  }

  // ---- Polling lifecycle ---------------------------------------------------

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    if (destroyed || pollTimer !== null) return;
    pollTimer = setInterval(() => {
      if (destroyed || document.visibilityState === "hidden") return;
      void loadTorrents({ initial: false });
    }, POLL_INTERVAL_MS);
  }

  function handleVisibility() {
    if (destroyed) return;
    if (document.visibilityState === "hidden") {
      stopPolling();
    } else {
      void loadTorrents({ initial: false });
      void loadPlugins();
      startPolling();
    }
  }

  function refreshAll() {
    haptic(6);
    if (refreshButton.disabled) return;
    void loadTorrents({ initial: false });
    void loadPlugins();
  }

  refreshButton.addEventListener("click", refreshAll);

  installForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (destroyed || installButton.disabled) return;
    const url = installInput.value.trim();
    if (!pluginUrlValid(url)) {
      showToast("Enter a valid http(s) plugin URL", { type: "error" });
      installInput.focus();
      return;
    }
    haptic(6);
    installButton.disabled = true;
    installButton.setAttribute("aria-busy", "true");
    installButton.textContent = "Installing…";
    try {
      await api.qbtInstallPlugin(url, { signal: signal ?? undefined });
      if (destroyed) return;
      installInput.value = "";
      haptic(8);
      showToast("Search plugin installed", { type: "success" });
      await loadPlugins();
    } catch (err) {
      if (destroyed) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      showToast(err?.message || "Could not install the search plugin", {
        type: "error",
      });
    } finally {
      installButton.disabled = false;
      installButton.removeAttribute("aria-busy");
      installButton.textContent = "Install";
    }
  });

  document.addEventListener("visibilitychange", handleVisibility);
  startPolling();

  const initialGen = ++viewGeneration;
  if (initialGen) {
    renderList();
    void loadTorrents({ initial: true });
    void loadPlugins();
  }

  function cleanup() {
    destroyed = true;
    viewGeneration += 1;
    stopPolling();
    document.removeEventListener("visibilitychange", handleVisibility);
    addSheet.destroy();
    detailSheet.destroy();
  }

  signal?.addEventListener("abort", cleanup, { once: true });

  return {
    element: section,
    cleanup,
    title: "Torrents",
  };
}
