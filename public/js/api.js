// Fetch wrapper with a unified error shape for all backend `/api/*` calls.

export class ApiError extends Error {
  constructor(message, { code = "unknown", status = 0, details = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function isAbortError(err) {
  return Boolean(err && (err.name === "AbortError" || err.name === "TimeoutError"));
}

export function withQuery(path, params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (entry !== undefined && entry !== null && entry !== "") {
          search.append(key, String(entry));
        }
      }
    } else {
      search.append(key, String(value));
    }
  }
  const qs = search.toString();
  if (!qs) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${qs}`;
}

export async function apiFetch(
  path,
  { method = "GET", body, headers = {}, signal, ...rest } = {},
) {
  const init = {
    method: method.toUpperCase(),
    credentials: "same-origin",
    ...rest,
    headers: { Accept: "application/json", ...headers },
    signal,
  };

  if (body !== undefined && init.method !== "GET" && init.method !== "HEAD") {
    const isForm =
      typeof FormData !== "undefined" && body instanceof FormData;
    if (isForm) {
      init.body = body;
    } else {
      init.headers = {
        ...init.headers,
        "Content-Type": "application/json",
      };
      init.body = typeof body === "string" ? body : JSON.stringify(body);
    }
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new ApiError(
      "Could not reach the Pandora server. Check that it is running and try again.",
      { code: "network_error" },
    );
  }

  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    rawText = "";
  }

  let data = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = rawText;
    }
  }

  if (!response.ok) {
    const payload =
      data && typeof data === "object" && data !== null ? data.error : null;
    const code =
      payload && typeof payload.code === "string"
        ? payload.code
        : `http_${response.status}`;
    const message =
      payload && typeof payload.message === "string" && payload.message
        ? payload.message
        : typeof data === "string" && data.trim()
          ? data.trim()
          : response.statusText || `Request failed (HTTP ${response.status})`;
    throw new ApiError(message, {
      code,
      status: response.status,
      details: data,
    });
  }

  return data;
}

export function apiGet(path, options = {}) {
  return apiFetch(path, { ...options, method: "GET" });
}

export function apiPost(path, body, options = {}) {
  return apiFetch(path, { ...options, method: "POST", body });
}

export function apiPut(path, body, options = {}) {
  return apiFetch(path, { ...options, method: "PUT", body });
}

export function apiDelete(path, options = {}) {
  return apiFetch(path, { ...options, method: "DELETE" });
}

export const api = {
  health: (options) => apiGet("/api/health", options),

  getSettings: (options) => apiGet("/api/settings", options),
  saveSettings: (patch, options) => apiPut("/api/settings", patch, options),
  testService: (service, options) =>
    apiPost("/api/settings/test", { service }, options),

  tmdbMovies: (filter, params = {}, options = {}) =>
    apiGet(withQuery(`/api/tmdb/movies/${encodeURIComponent(filter)}`, params), options),
  tmdbTv: (filter, params = {}, options = {}) =>
    apiGet(withQuery(`/api/tmdb/tv/${encodeURIComponent(filter)}`, params), options),
  tmdbSearch: (type, query, page = 1, options = {}) =>
    apiGet(withQuery("/api/tmdb/search", { type, query, page }), options),
  tmdbMovie: (id, options = {}) =>
    apiGet(`/api/tmdb/movie/${encodeURIComponent(String(id))}`, options),
  tmdbTvDetail: (id, options = {}) =>
    apiGet(`/api/tmdb/tv/${encodeURIComponent(String(id))}`, options),
  tmdbGenres: (type, options = {}) =>
    apiGet(`/api/tmdb/genres/${encodeURIComponent(type)}`, options),
  tmdbRecommendations: (type, id, options = {}) =>
    apiGet(
      `/api/tmdb/${encodeURIComponent(type)}/${encodeURIComponent(String(id))}/recommendations`,
      options,
    ),
  tmdbSeason: (tvId, seasonNumber, options = {}) =>
    apiGet(
      `/api/tmdb/tv/${encodeURIComponent(String(tvId))}/season/${encodeURIComponent(String(seasonNumber))}`,
      options,
    ),
  tmdbPerson: (id, options = {}) =>
    apiGet(`/api/tmdb/person/${encodeURIComponent(String(id))}`, options),
  tmdbWatchProviders: (type, id, region, options = {}) =>
    apiGet(
      withQuery(
        `/api/tmdb/${encodeURIComponent(type)}/${encodeURIComponent(String(id))}/watch-providers`,
        region ? { region } : {},
      ),
      options,
    ),
  tmdbCollection: (id, options = {}) =>
    apiGet(`/api/tmdb/collection/${encodeURIComponent(String(id))}`, options),

  qbtSearch: (payload, options = {}) =>
    apiPost("/api/qbt/search", payload, options),
  qbtDownload: (payload, options = {}) =>
    apiPost("/api/qbt/download", payload, options),
  qbtAdd: (payload, options = {}) =>
    apiPost("/api/qbt/add", payload, options),
  qbtTorrents: (options = {}) => apiGet("/api/qbt/torrents", options),
  qbtTorrentAction: (hash, action, options = {}) =>
    apiPost(
      `/api/qbt/torrents/${encodeURIComponent(String(hash))}/${encodeURIComponent(String(action))}`,
      undefined,
      options,
    ),
  qbtBulkAction: (action, options = {}) =>
    apiPost(`/api/qbt/torrents/all/${encodeURIComponent(String(action))}`, undefined, options),
  qbtSetSpeedMode: (enabled, options = {}) =>
    apiPost("/api/qbt/transfer/speed-mode", { enabled: Boolean(enabled) }, options),
  qbtTorrentFiles: (hash, options = {}) =>
    apiGet(`/api/qbt/torrents/${encodeURIComponent(String(hash))}/files`, options),
  qbtSetFilePriority: (hash, ids, priority, options = {}) =>
    apiPost(
      `/api/qbt/torrents/${encodeURIComponent(String(hash))}/file-priority`,
      { ids, priority },
      options,
    ),
  qbtDeleteTorrent: (hash, deleteFiles = false, options = {}) =>
    apiPost(
      `/api/qbt/torrents/${encodeURIComponent(String(hash))}/delete`,
      { deleteFiles: Boolean(deleteFiles) },
      options,
    ),
  qbtPlugins: (options = {}) => apiGet("/api/qbt/plugins", options),
  qbtInstallPlugin: (url, options = {}) =>
    apiPost("/api/qbt/plugins/install", { url }, options),

  watchlist: (options = {}) => apiGet("/api/watchlist", options),
  watchlistStatus: (mediaType, id, options = {}) =>
    apiGet(
      `/api/watchlist/${encodeURIComponent(String(mediaType))}/${encodeURIComponent(String(id))}`,
      options,
    ),
  watchlistAdd: (mediaType, id, entry, options = {}) =>
    apiPut(
      `/api/watchlist/${encodeURIComponent(String(mediaType))}/${encodeURIComponent(String(id))}`,
      entry,
      options,
    ),
  watchlistRemove: (mediaType, id, options = {}) =>
    apiDelete(
      `/api/watchlist/${encodeURIComponent(String(mediaType))}/${encodeURIComponent(String(id))}`,
      options,
    ),
};
