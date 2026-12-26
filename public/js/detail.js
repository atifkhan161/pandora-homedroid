// Pure detail-page helpers (DOM-free so they can be property-tested in Bun).

function normalizeTitle(value) {
  const raw =
    typeof value === "string"
      ? value
      : value === null || value === undefined
        ? ""
        : String(value);
  return raw.replace(/\s+/g, " ").trim();
}

function normalizeYear(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 1 && value <= 9999
      ? String(value)
      : "";
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return /^\d{4}$/.test(trimmed) ? trimmed : "";
  }
  return "";
}

function normalizeSeason(value) {
  if (typeof value === "string" && value.trim() === "") return 1;
  if (value === null || value === undefined) return 1;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return 1;
  return n;
}

/**
 * Build the editable qBittorrent search prefill for a title.
 * Movies: `Title Year` (year omitted when missing/invalid).
 * TV: `Title S01` with the season zero-padded to at least two digits.
 */
export function buildTorrentQuery(input = {}) {
  const data = input && typeof input === "object" ? input : {};
  const kind = (data.mediaType ?? data.type) === "tv" ? "tv" : "movie";
  const title = normalizeTitle(data.title);

  if (kind === "tv") {
    const season = normalizeSeason(data.season);
    const suffix = `S${String(season).padStart(2, "0")}`;
    return title ? `${title} ${suffix}` : suffix;
  }

  const year = normalizeYear(data.year);
  return [title, year].filter(Boolean).join(" ");
}

/**
 * Normalize a TMDB seasons array into a sorted, unique season list with
 * safe fallbacks for missing names/counts/dates.
 */
export function deriveSeasons(rawSeasons) {
  if (!Array.isArray(rawSeasons)) return [];
  const byNumber = new Map();
  for (const entry of rawSeasons) {
    if (!entry || typeof entry !== "object") continue;
    const number = entry.seasonNumber;
    if (
      typeof number !== "number" ||
      !Number.isFinite(number) ||
      !Number.isInteger(number) ||
      number < 0
    ) {
      continue;
    }
    if (byNumber.has(number)) continue;

    const rawName = typeof entry.name === "string" ? entry.name : "";
    const name = rawName.trim() || `Season ${number}`;
    const rawEpisodes = Number(entry.episodeCount);
    const episodeCount = Number.isFinite(rawEpisodes)
      ? Math.max(0, Math.trunc(rawEpisodes))
      : 0;
    const rawAirDate = typeof entry.airDate === "string" ? entry.airDate.trim() : "";
    const airDate = rawAirDate || null;

    byNumber.set(number, { seasonNumber: number, name, episodeCount, airDate });
  }
  return [...byNumber.values()].sort((a, b) => a.seasonNumber - b.seasonNumber);
}

const ERROR_COPY = {
  unconfigured: {
    title: "qBittorrent isn't configured",
    message:
      "Add a qBittorrent URL with an API key or username and password in Settings.",
    link: { href: "/settings", label: "Open Settings" },
  },
  "no-plugins": {
    title: "No search plugins",
    message:
      "qBittorrent has no enabled search plugins. It needs Python and at least one search plugin — install one from the Torrents page or the qBittorrent Web UI.",
    link: { href: "/torrents", label: "Open Torrents" },
  },
  unreachable: {
    title: "Can't reach qBittorrent",
    message:
      "Check that qBittorrent is running and the URL in Settings is correct, then try again.",
    link: null,
  },
  "slots-full": {
    title: "All search slots are busy",
    message:
      "qBittorrent already has 5 searches running. Wait for one to finish and try again.",
    link: null,
  },
  auth: {
    title: "qBittorrent rejected the credentials",
    message:
      "Check the API key or username and password in Settings, then try again.",
    link: { href: "/settings", label: "Open Settings" },
  },
  error: {
    title: "Search failed",
    message: "Could not search qBittorrent. Try again in a moment.",
    link: null,
  },
};

function errorKind(err) {
  const code =
    err && typeof err === "object" && typeof err.code === "string"
      ? err.code
      : undefined;
  if (code === "qbt_not_configured") return "unconfigured";
  if (code === "no_plugins") return "no-plugins";
  if (code === "qbt_unreachable") return "unreachable";
  if (code === "search_slots_full") return "slots-full";
  if (code === "qbt_auth_failed") return "auth";
  if (code === "qbt_error") return "error";
  const status =
    err && typeof err === "object" && typeof err.status === "number"
      ? err.status
      : undefined;
  if (!code && status === 409) return "slots-full";
  if (!code && (status === 401 || status === 403)) return "auth";
  return "error";
}

/**
 * Map an ApiError (or plain error-like object) from a qBittorrent call to a
 * user-facing error state: `{ kind, title, message, link }`.
 */
export function mapQbtError(err) {
  const kind = errorKind(err);
  const copy = ERROR_COPY[kind] ?? ERROR_COPY.error;
  const rawMessage =
    err && typeof err === "object" && typeof err.message === "string"
      ? err.message.trim()
      : "";
  return {
    kind,
    title: copy.title,
    message: rawMessage || copy.message,
    link: copy.link,
  };
}

/**
 * Classify a completed qBittorrent search payload into its result state:
 * `empty`, `partial` (timed out with some results), or `results`.
 */
export function searchOutcomeState({ results = [], partial = false } = {}) {
  const list = Array.isArray(results) ? results : [];
  if (list.length === 0) return "empty";
  return partial ? "partial" : "results";
}

/**
 * Build the plugin pill model for the torrent search sheet (R11.1, R11.2):
 * "All plugins" plus one pill per enabled search plugin, labelled with the
 * plugin's full name falling back to its short name, sorted by label.
 * Exactly one pill is selected: an explicit `selectedKey` wins when it
 * matches a pill; otherwise YTS is the default when an enabled `yts` plugin
 * exists, else "All plugins". A plugin literally named "all" is skipped so
 * its key cannot collide with the All pill. Pure — property-tested by
 * pages.test.ts (CP26).
 */
export function buildPluginPills(plugins, selectedKey) {
  const list = Array.isArray(plugins) ? plugins : [];
  const seen = new Set(["all"]);
  const pluginPills = [];
  for (const plugin of list) {
    if (!plugin || typeof plugin !== "object") continue;
    if (plugin.enabled !== true) continue;
    const name = typeof plugin.name === "string" ? plugin.name.trim() : "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const fullName =
      typeof plugin.fullName === "string" ? plugin.fullName.trim() : "";
    pluginPills.push({ key: name, label: fullName || name });
  }
  pluginPills.sort((a, b) => a.label.localeCompare(b.label));

  const pills = [{ key: "all", label: "All plugins" }, ...pluginPills];

  let selected = null;
  if (typeof selectedKey === "string") {
    const trimmed = selectedKey.trim();
    if (pills.some((pill) => pill.key === trimmed)) selected = trimmed;
  }
  if (selected === null) selected = seen.has("yts") ? "yts" : "all";

  return pills.map((pill) => ({
    key: pill.key,
    label: pill.label,
    selected: pill.key === selected,
  }));
}
