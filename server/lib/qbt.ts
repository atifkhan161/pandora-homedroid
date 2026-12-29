import { AppError, ValidationError } from "./errors.ts";
import { guardBaseUrl, type FetchLike } from "./http.ts";

export { guardBaseUrl };

export const QBT_TIMEOUT_MS = 8000;
export const QBT_POLL_INTERVAL_MS = 500;
export const QBT_SEARCH_TIMEOUT_MS = 15000;

export class QbtNotConfiguredError extends AppError {
  constructor(
    message = "qBittorrent credentials are not configured. Add an API key or a username and password in Settings.",
  ) {
    super("qbt_not_configured", message, 503);
  }
}

export class QbtAuthError extends AppError {
  constructor(message: string, status = 401) {
    super("qbt_auth_failed", message, status);
  }
}

export class QbtUnreachableError extends AppError {
  constructor(
    message = "Could not reach qBittorrent. Check that qBittorrent is running and the URL in Settings is correct.",
    status = 503,
  ) {
    super("qbt_unreachable", message, status);
  }
}

export type QbtSearchErrorCode = "search_slots_full" | "no_plugins";

export class QbtSearchError extends AppError {
  constructor(code: QbtSearchErrorCode, message: string) {
    super(code, message, code === "search_slots_full" ? 409 : 503);
  }
}

export class QbtError extends AppError {
  constructor(code: string, message: string, status = 502) {
    super(code, message, status);
  }
}

export interface QbtClientOptions {
  baseUrl: string;
  apiKey?: string;
  username?: string;
  password?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  pollIntervalMs?: number;
  searchTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface QbtPlugin {
  name: string;
  enabled: boolean;
  url: string;
  categoryCount: number;
  fullName: string;
}

export interface QbtSearchResultRow {
  fileName: string;
  fileSize: number;
  fileUrl: string;
  descrLink: string;
  siteUrl: string;
  nbSeeders: number;
  nbLeechers: number;
  engineName?: string;
}

export interface QbtSearchOutcome {
  results: QbtSearchResultRow[];
  partial: boolean;
  total: number;
  plugins: QbtPlugin[];
}

export interface QbtTorrent {
  hash: string;
  name: string;
  state: string;
  progress: number;
  size: number;
  seeds: number;
  peers: number;
  dlspeed: number;
  upspeed: number;
  eta: number;
  ratio: number;
  savePath: string;
  magnetUri: string;
  addedOn: number | null;
  tracker: string;
}

export interface QbtTorrentFile {
  index: number;
  name: string;
  size: number;
  progress: number;
  priority: number;
}

export interface QbtTransferInfo {
  downloadSpeed: number;
  uploadSpeed: number;
  freeSpace: number | null;
  altSpeedEnabled: boolean;
}

export function validateTorrentAddUrl(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("Torrent URL must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    throw new ValidationError("Torrent URL or magnet link is required");
  }
  if (trimmed.length > 4096) {
    throw new ValidationError("Torrent URL must be 4096 characters or fewer");
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new ValidationError("Torrent URL must not contain control characters");
  }
  if (trimmed.toLowerCase().startsWith("magnet:")) {
    if (!/^magnet:\?/i.test(trimmed)) {
      throw new ValidationError("Magnet link must start with magnet:?");
    }
    if (!/[?&]xt=urn:(btih|btmh):[A-Za-z0-9]{16,}/i.test(trimmed)) {
      throw new ValidationError("Magnet link must include a valid btih or btmh info hash");
    }
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError("Enter a valid magnet link or http(s) torrent URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ValidationError("Only magnet:, http://, and https:// links are allowed");
  }
  if (!parsed.hostname) {
    throw new ValidationError("Torrent URL must include a host");
  }
  return trimmed;
}

export interface QbtDownloadResult {
  ok: true;
  via: "downloadTorrent" | "torrents_add";
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTimeoutLike(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("name" in err)) return false;
  const name = (err as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function toNonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const n = Math.trunc(value);
  if (n < 0) return 0;
  return Math.min(n, Number.MAX_SAFE_INTEGER);
}

function toFiniteNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return value;
}

function extractSessionCookie(headers: Headers): string | null {
  let entries: string[];
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === "function") {
    entries = withGetSetCookie.getSetCookie();
  } else {
    const combined = headers.get("set-cookie") ?? "";
    entries = combined === "" ? [] : combined.split(/,(?=\s*[^;=,\s]+=)/);
  }
  for (const entry of entries) {
    if (!entry) continue;
    const pair = entry.split(";")[0]?.trim() ?? "";
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (name.toUpperCase() === "SID" || /^QBT_SID_/i.test(name)) {
      return `${name}=${value}`;
    }
  }
  return null;
}

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new QbtError("qbt_error", "qBittorrent returned an invalid response.", 502);
  }
}

async function responseTextFails(res: Response): Promise<boolean> {
  try {
    const text = (await res.text()).trim();
    return /^fails\.?$/i.test(text);
  } catch {
    return false;
  }
}

function validateFileUrl(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("fileUrl must be a string");
  }
  const value = raw.trim();
  if (value === "") throw new ValidationError("fileUrl is required");
  if (/^magnet:\?/i.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ValidationError("fileUrl must be a magnet link or an http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ValidationError("fileUrl must be a magnet link or an http(s) URL");
  }
  return value;
}

interface RequestOptions {
  method?: "GET" | "POST";
  form?: Record<string, string>;
  query?: Record<string, string>;
}

export class QbtClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly username?: string;
  private readonly password?: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly searchTimeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private cookie?: string;
  private loginPromise?: Promise<void>;

  constructor(options: QbtClientOptions) {
    if (!isRecord(options)) {
      throw new ValidationError("qBittorrent options are required");
    }
    this.baseUrl = guardBaseUrl(options.baseUrl);
    const apiKey =
      typeof options.apiKey === "string" && options.apiKey.trim() !== ""
        ? options.apiKey.trim()
        : undefined;
    const username =
      typeof options.username === "string" && options.username.trim() !== ""
        ? options.username.trim()
        : undefined;
    const password =
      typeof options.password === "string" && options.password !== ""
        ? options.password
        : undefined;
    if (!apiKey && !(username && password)) {
      throw new QbtNotConfiguredError();
    }
    this.apiKey = apiKey;
    this.username = username;
    this.password = password;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => fetch(input, init));
    const timeoutMs =
      typeof options.timeoutMs === "number" &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : QBT_TIMEOUT_MS;
    const pollIntervalMs =
      typeof options.pollIntervalMs === "number" &&
      Number.isFinite(options.pollIntervalMs) &&
      options.pollIntervalMs >= 0
        ? options.pollIntervalMs
        : QBT_POLL_INTERVAL_MS;
    const searchTimeoutMs =
      typeof options.searchTimeoutMs === "number" &&
      Number.isFinite(options.searchTimeoutMs) &&
      options.searchTimeoutMs >= 0
        ? options.searchTimeoutMs
        : QBT_SEARCH_TIMEOUT_MS;
    this.timeoutMs = timeoutMs;
    this.pollIntervalMs = pollIntervalMs;
    this.searchTimeoutMs = searchTimeoutMs;
    this.sleep =
      options.sleep ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? (() => Date.now());
  }

  private async rawFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (isTimeoutLike(err)) {
        throw new QbtUnreachableError(
          "qBittorrent request timed out. Check that qBittorrent is running and the URL is correct.",
        );
      }
      throw new QbtUnreachableError(
        "Could not reach qBittorrent. Check that qBittorrent is running and the URL in Settings is correct.",
      );
    }
  }

  private async login(): Promise<void> {
    if (this.apiKey) return;
    const body = new URLSearchParams({
      username: this.username ?? "",
      password: this.password ?? "",
    }).toString();
    const res = await this.rawFetch(`${this.baseUrl}/api/v2/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "text/plain",
        Referer: this.baseUrl,
        Origin: this.baseUrl,
      },
      body,
    });
    if (res.status === 401 || res.status === 403) {
      throw new QbtAuthError(
        `qBittorrent rejected the username or password (HTTP ${res.status}).`,
      );
    }
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent login returned HTTP ${res.status}.`,
        502,
      );
    }
    let text = "";
    try {
      text = (await res.text()).trim();
    } catch {
      text = "";
    }
    if (/^fails\.?$/i.test(text)) {
      throw new QbtAuthError("qBittorrent rejected the username or password.");
    }
    const cookie = extractSessionCookie(res.headers);
    if (!cookie) {
      throw new QbtAuthError(
        "qBittorrent login did not return a session cookie.",
      );
    }
    this.cookie = cookie;
  }

  private async ensureLoggedIn(): Promise<void> {
    if (this.apiKey) return;
    if (this.cookie) return;
    if (!this.loginPromise) {
      this.loginPromise = this.login().finally(() => {
        this.loginPromise = undefined;
      });
    }
    await this.loginPromise;
  }

  private async sendRequest(
    path: string,
    options: RequestOptions,
    allowRetry: boolean,
  ): Promise<Response> {
    await this.ensureLoggedIn();

    const url = new URL(`${this.baseUrl}${path}`);
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        url.searchParams.set(key, value);
      }
    }
    const headers: Record<string, string> = {
      accept: "application/json",
      Referer: this.baseUrl,
      Origin: this.baseUrl,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    } else if (this.cookie) {
      headers.Cookie = this.cookie;
    }
    let body: string | undefined;
    if (options.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(options.form).toString();
    }

    const res = await this.rawFetch(url.toString(), {
      method: options.method ?? "GET",
      headers,
      body,
    });

    if (res.status === 403 && !this.apiKey && allowRetry) {
      // Re-login exactly once, then retry the same request.
      this.cookie = undefined;
      await this.login();
      return await this.sendRequest(path, options, false);
    }
    if (res.status === 401 || res.status === 403) {
      throw new QbtAuthError(
        res.status === 403
          ? "qBittorrent rejected the request (HTTP 403). Check the credentials in Settings."
          : `qBittorrent rejected the credentials (HTTP ${res.status}).`,
      );
    }
    return res;
  }

  async plugins(): Promise<QbtPlugin[]> {
    const res = await this.sendRequest(
      "/api/v2/search/plugins",
      { method: "GET" },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} while listing search plugins.`,
        502,
      );
    }
    const data = await parseJson(res);
    if (!Array.isArray(data)) {
      throw new QbtError(
        "qbt_error",
        "qBittorrent returned an unexpected search plugins response.",
        502,
      );
    }
    return data.map((item) => {
      const obj = isRecord(item) ? item : {};
      const categories = obj.categories;
      let categoryCount = 0;
      if (Array.isArray(categories)) {
        categoryCount = categories.length;
      } else if (typeof categories === "number" && Number.isFinite(categories)) {
        categoryCount = Math.max(0, Math.trunc(categories));
      }
      return {
        name: typeof obj.name === "string" ? obj.name : "",
        enabled: obj.enabled === true,
        url: typeof obj.url === "string" ? obj.url : "",
        categoryCount,
        fullName: typeof obj.fullName === "string" ? obj.fullName : "",
      };
    });
  }

  private async searchStatus(jobId: string): Promise<string> {
    const res = await this.sendRequest(
      "/api/v2/search/status",
      { method: "GET", query: { id: jobId } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent search status returned HTTP ${res.status}.`,
        502,
      );
    }
    const data = await parseJson(res);
    let status: unknown;
    if (Array.isArray(data)) {
      const first: unknown = data[0];
      status = isRecord(first) ? first.status : undefined;
    } else if (isRecord(data)) {
      status = data.status;
    }
    return typeof status === "string" ? status.trim().toLowerCase() : "";
  }

  private async searchResults(
    jobId: string,
  ): Promise<{ results: QbtSearchResultRow[]; total: number; status: string }> {
    const res = await this.sendRequest(
      "/api/v2/search/results",
      { method: "GET", query: { id: jobId } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent search results returned HTTP ${res.status}.`,
        502,
      );
    }
    const data = await parseJson(res);
    if (!isRecord(data)) {
      throw new QbtError(
        "qbt_error",
        "qBittorrent returned an unexpected search results response.",
        502,
      );
    }
    const rawResults = Array.isArray(data.results) ? data.results : [];
    const results: QbtSearchResultRow[] = [];
    for (const item of rawResults) {
      if (!isRecord(item)) continue;
      const row: QbtSearchResultRow = {
        fileName: typeof item.fileName === "string" ? item.fileName : "",
        fileSize: toNonNegInt(item.fileSize),
        fileUrl: typeof item.fileUrl === "string" ? item.fileUrl : "",
        descrLink: typeof item.descrLink === "string" ? item.descrLink : "",
        siteUrl: typeof item.siteUrl === "string" ? item.siteUrl : "",
        nbSeeders: toNonNegInt(item.nbSeeders),
        nbLeechers: toNonNegInt(item.nbLeechers),
      };
      if (typeof item.engineName === "string" && item.engineName.trim() !== "") {
        row.engineName = item.engineName;
      }
      results.push(row);
    }
    const total =
      typeof data.total === "number" && Number.isFinite(data.total)
        ? Math.max(0, Math.trunc(data.total))
        : results.length;
    const status =
      typeof data.status === "string" ? data.status.trim().toLowerCase() : "";
    return { results, total, status };
  }

  private async cleanupJob(jobId: string): Promise<void> {
    for (const path of ["/api/v2/search/stop", "/api/v2/search/delete"]) {
      try {
        await this.sendRequest(path, { method: "POST", form: { id: jobId } }, true);
      } catch {
        // Best-effort cleanup: never mask the search outcome or skip delete.
      }
    }
  }

  async search(
    pattern: string,
    opts: { plugin?: string } = {},
  ): Promise<QbtSearchOutcome> {
    if (typeof pattern !== "string" || pattern.trim() === "") {
      throw new ValidationError("Search pattern is required");
    }
    const trimmed = pattern.trim();
    if (trimmed.length > 300) {
      throw new ValidationError("Search pattern must be 300 characters or fewer");
    }

    const plugins = await this.plugins();
    if (!plugins.some((plugin) => plugin.enabled)) {
      throw new QbtSearchError(
        "no_plugins",
        "No enabled search plugins installed in qBittorrent. qBittorrent search needs Python and at least one enabled search plugin; Homedroid's qBittorrent module ships neither. Install Python and a search plugin in the qBittorrent Web UI or from the Torrents page.",
      );
    }

    // R11.3: scope the search to one plugin when requested. qBittorrent's
    // search/start accepts a single plugin name in its plugins parameter.
    let pluginParam = "enabled";
    const requestedRaw = opts?.plugin;
    if (requestedRaw !== undefined && requestedRaw !== null) {
      if (typeof requestedRaw !== "string") {
        throw new ValidationError("plugin must be a string");
      }
      const requested = requestedRaw.trim();
      if (requested !== "") {
        const match = plugins.find(
          (plugin) => plugin.enabled && plugin.name === requested,
        );
        if (!match) {
          throw new ValidationError(
            `plugin must be an enabled qBittorrent search plugin; "${requested}" is unknown or disabled.`,
          );
        }
        pluginParam = requested;
      }
    }

    const startRes = await this.sendRequest(
      "/api/v2/search/start",
      {
        method: "POST",
        form: { pattern: trimmed, plugins: pluginParam, category: "all" },
      },
      true,
    );
    if (startRes.status === 409) {
      throw new QbtSearchError(
        "search_slots_full",
        "qBittorrent already has 5 searches running. Wait for one to finish and try again.",
      );
    }
    if (!startRes.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent could not start the search (HTTP ${startRes.status}).`,
        502,
      );
    }
    const startData = await parseJson(startRes);
    const jobIdRaw = isRecord(startData) ? startData.id : undefined;
    let jobId: string;
    if (typeof jobIdRaw === "number" && Number.isFinite(jobIdRaw)) {
      jobId = String(Math.trunc(jobIdRaw));
    } else if (typeof jobIdRaw === "string" && jobIdRaw.trim() !== "") {
      jobId = jobIdRaw.trim();
    } else {
      throw new QbtError(
        "qbt_error",
        "qBittorrent did not return a search job id.",
        502,
      );
    }

    let partial = false;
    try {
      const deadline = this.now() + this.searchTimeoutMs;
      while (true) {
        const status = await this.searchStatus(jobId);
        if (status === "stopped") break;
        if (this.now() >= deadline) {
          partial = true;
          break;
        }
        await this.sleep(this.pollIntervalMs);
        if (this.now() >= deadline) {
          partial = true;
          break;
        }
      }
      const collected = await this.searchResults(jobId);
      return {
        results: collected.results,
        partial,
        total: collected.total,
        plugins,
      };
    } finally {
      await this.cleanupJob(jobId);
    }
  }

  async download(fileUrl: string, pluginName?: string): Promise<QbtDownloadResult> {
    const url = validateFileUrl(fileUrl);
    let plugin: string | undefined;
    if (pluginName !== undefined && pluginName !== null) {
      if (typeof pluginName !== "string") {
        throw new ValidationError("pluginName must be a string");
      }
      const trimmed = pluginName.trim();
      if (trimmed !== "") plugin = trimmed;
    }

    if (plugin) {
      try {
        const res = await this.sendRequest(
          "/api/v2/search/downloadTorrent",
          { method: "POST", form: { torrentUrl: url, pluginName: plugin } },
          true,
        );
        if (res.ok && !(await responseTextFails(res))) {
          return {
            ok: true,
            via: "downloadTorrent",
            message: "Sent to qBittorrent",
          };
        }
      } catch {
        // Fall through to the generic torrents/add endpoint.
      }
    }

    const addRes = await this.sendRequest(
      "/api/v2/torrents/add",
      { method: "POST", form: { urls: url } },
      true,
    );
    if (!addRes.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent rejected the torrent (HTTP ${addRes.status}).`,
        502,
      );
    }
    if (await responseTextFails(addRes)) {
      throw new QbtError("qbt_error", "qBittorrent rejected the torrent.", 502);
    }
    return { ok: true, via: "torrents_add", message: "Sent to qBittorrent" };
  }

  async torrents(): Promise<QbtTorrent[]> {
    const res = await this.sendRequest(
      "/api/v2/torrents/info",
      { method: "GET" },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent torrent list returned HTTP ${res.status}.`,
        502,
      );
    }
    const data = await parseJson(res);
    if (!Array.isArray(data)) {
      throw new QbtError(
        "qbt_error",
        "qBittorrent returned an unexpected torrent list response.",
        502,
      );
    }
    const torrents: QbtTorrent[] = [];
    for (const item of data) {
      if (!isRecord(item)) continue;
      const addedRaw = item.added_on;
      const addedOn =
        typeof addedRaw === "number" && Number.isFinite(addedRaw) && addedRaw > 0
          ? Math.trunc(addedRaw)
          : null;
      torrents.push({
        hash: typeof item.hash === "string" ? item.hash : "",
        name: typeof item.name === "string" ? item.name : "",
        state: typeof item.state === "string" ? item.state : "",
        progress: toFiniteNumber(item.progress),
        size: toNonNegInt(item.size),
        seeds: toNonNegInt(item.num_seeds ?? item.seeds),
        peers: toNonNegInt(item.num_leechs ?? item.peers),
        dlspeed: toNonNegInt(item.dlspeed),
        upspeed: toNonNegInt(item.upspeed),
        eta: toNonNegInt(item.eta),
        ratio: Math.max(0, toFiniteNumber(item.ratio)),
        savePath: typeof item.save_path === "string" ? item.save_path : "",
        magnetUri: typeof item.magnet_uri === "string" ? item.magnet_uri : "",
        addedOn,
        tracker: typeof item.tracker === "string" ? item.tracker : "",
      });
    }
    return torrents;
  }

  async getAltSpeedMode(): Promise<boolean> {
    try {
      const res = await this.sendRequest(
        "/api/v2/transfer/speedLimitsMode",
        { method: "GET" },
        true,
      );
      if (!res.ok) return false;
      const text = (await res.text()).trim();
      return text === "1";
    } catch {
      return false;
    }
  }

  async setAltSpeedMode(enabled: boolean): Promise<boolean> {
    const target = Boolean(enabled);
    const current = await this.getAltSpeedMode();
    if (current === target) return target;
    const res = await this.sendRequest(
      "/api/v2/transfer/toggleSpeedLimitsMode",
      { method: "POST" },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} toggling speed limits.`,
        502,
      );
    }
    return target;
  }

  async transferInfo(): Promise<QbtTransferInfo> {
    const [res, altSpeedEnabled] = await Promise.all([
      this.sendRequest("/api/v2/transfer/info", { method: "GET" }, true),
      this.getAltSpeedMode(),
    ]);
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent transfer info returned HTTP ${res.status}.`,
        502,
      );
    }
    const data = await parseJson(res);
    const obj = isRecord(data) ? data : {};
    const freeSpace =
      typeof obj.free_space_on_disk === "number" &&
      Number.isFinite(obj.free_space_on_disk)
        ? Math.max(0, Math.trunc(obj.free_space_on_disk))
        : null;
    return {
      downloadSpeed: toNonNegInt(obj.dl_info_speed),
      uploadSpeed: toNonNegInt(obj.up_info_speed),
      freeSpace,
      altSpeedEnabled,
    };
  }

  private validateHash(hash: unknown): string {
    if (typeof hash !== "string" || !/^[A-Za-z0-9]{1,128}$/.test(hash)) {
      throw new ValidationError("Torrent hash is not valid");
    }
    return hash;
  }

  private async torrentAction(path: string, hash: string): Promise<void> {
    const validHash = this.validateHash(hash);
    const res = await this.sendRequest(
      path,
      { method: "POST", form: { hashes: validHash } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} for the torrent action.`,
        502,
      );
    }
  }

  async pause(hash: string): Promise<void> {
    await this.torrentAction("/api/v2/torrents/stop", hash);
  }

  async resume(hash: string): Promise<void> {
    await this.torrentAction("/api/v2/torrents/start", hash);
  }

  async pauseAll(): Promise<void> {
    const res = await this.sendRequest(
      "/api/v2/torrents/stop",
      { method: "POST", form: { hashes: "all" } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} pausing all torrents.`,
        502,
      );
    }
  }

  async resumeAll(): Promise<void> {
    const res = await this.sendRequest(
      "/api/v2/torrents/start",
      { method: "POST", form: { hashes: "all" } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} resuming all torrents.`,
        502,
      );
    }
  }

  async deleteTorrent(hash: string, deleteFiles = false): Promise<void> {
    const validHash = this.validateHash(hash);
    const res = await this.sendRequest(
      "/api/v2/torrents/delete",
      {
        method: "POST",
        form: { hashes: validHash, deleteFiles: deleteFiles ? "true" : "false" },
      },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} deleting the torrent.`,
        502,
      );
    }
  }

  async torrentFiles(hash: string): Promise<QbtTorrentFile[]> {
    const validHash = this.validateHash(hash);
    const res = await this.sendRequest(
      "/api/v2/torrents/files",
      { method: "GET", query: { hash: validHash } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} loading torrent files.`,
        502,
      );
    }
    const data = await parseJson(res);
    if (!Array.isArray(data)) {
      throw new QbtError(
        "qbt_error",
        "qBittorrent returned an unexpected torrent files response.",
        502,
      );
    }
    const files: QbtTorrentFile[] = [];
    for (let i = 0; i < data.length; i += 1) {
      const item = data[i];
      if (!isRecord(item)) continue;
      const idx =
        typeof item.index === "number" && Number.isInteger(item.index) && item.index >= 0
          ? item.index
          : i;
      files.push({
        index: idx,
        name: typeof item.name === "string" ? item.name : `File ${idx}`,
        size: toNonNegInt(item.size),
        progress: Math.min(1, Math.max(0, toFiniteNumber(item.progress))),
        priority: toNonNegInt(item.priority),
      });
    }
    return files;
  }

  async setFilePriority(hash: string, ids: number[], priority: 0 | 1): Promise<void> {
    const validHash = this.validateHash(hash);
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ValidationError("ids must be a non-empty array of integers");
    }
    const cleanIds: number[] = [];
    for (const id of ids) {
      if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
        throw new ValidationError("file ids must be non-negative integers");
      }
      if (!cleanIds.includes(id)) cleanIds.push(id);
    }
    if (priority !== 0 && priority !== 1) {
      throw new ValidationError("priority must be 0 or 1");
    }
    const res = await this.sendRequest(
      "/api/v2/torrents/filePrio",
      {
        method: "POST",
        form: {
          hash: validHash,
          id: cleanIds.join("|"),
          priority: String(priority),
        },
      },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent returned HTTP ${res.status} updating file priority.`,
        502,
      );
    }
  }

  async addTorrentUrl(
    rawUrl: string,
    opts: { category?: string; savePath?: string } = {},
  ): Promise<void> {
    const url = validateTorrentAddUrl(rawUrl);
    const form: Record<string, string> = { urls: url };
    if (typeof opts.category === "string" && opts.category.trim() !== "") {
      form.category = opts.category.trim().slice(0, 100);
    }
    if (typeof opts.savePath === "string" && opts.savePath.trim() !== "") {
      form.savepath = opts.savePath.trim().slice(0, 500);
    }
    const res = await this.sendRequest(
      "/api/v2/torrents/add",
      { method: "POST", form },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent rejected the torrent (HTTP ${res.status}).`,
        502,
      );
    }
    if (await responseTextFails(res)) {
      throw new QbtError("qbt_error", "qBittorrent rejected the torrent.", 502);
    }
  }

  async installPlugin(url: string): Promise<void> {
    if (typeof url !== "string") {
      throw new ValidationError("Plugin URL must be a string");
    }
    const trimmed = url.trim();
    if (trimmed === "") throw new ValidationError("Plugin URL is required");
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ValidationError("Plugin URL is not a valid URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new ValidationError("Plugin URL must start with http:// or https://");
    }
    if (!parsed.hostname) {
      throw new ValidationError("Plugin URL must include a host");
    }
    if (parsed.username || parsed.password) {
      throw new ValidationError("Plugin URL must not contain credentials");
    }
    const res = await this.sendRequest(
      "/api/v2/search/installPlugin",
      { method: "POST", form: { sources: trimmed } },
      true,
    );
    if (!res.ok) {
      throw new QbtError(
        "qbt_error",
        `qBittorrent could not install the plugin (HTTP ${res.status}).`,
        502,
      );
    }
  }
}

export function resolvePluginName(
  result: unknown,
  plugins: readonly QbtPlugin[],
): string | null {
  if (!isRecord(result)) return null;
  for (const key of ["engineName", "pluginName"] as const) {
    const value = result[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  const siteUrl = result.siteUrl;
  if (typeof siteUrl !== "string" || siteUrl.trim() === "") return null;
  let siteHost: string;
  try {
    siteHost = new URL(siteUrl.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!siteHost) return null;
  const ordered = [...plugins].sort(
    (a, b) => Number(b.enabled) - Number(a.enabled),
  );
  for (const plugin of ordered) {
    if (!plugin || typeof plugin.url !== "string" || plugin.url.trim() === "") {
      continue;
    }
    try {
      const pluginHost = new URL(plugin.url.trim()).hostname.toLowerCase();
      if (
        pluginHost === siteHost &&
        typeof plugin.name === "string" &&
        plugin.name !== ""
      ) {
        return plugin.name;
      }
    } catch {
      continue;
    }
  }
  return null;
}
