import { ValidationError, toErrorResponse } from "../lib/errors.ts";
import { errorResponse, guardBaseUrl, jsonResponse, type FetchLike } from "../lib/http.ts";
import {
  FIELD_NAMES,
  maskedView,
  resolveSettings,
  saveSettings,
  type FieldName,
  type SettingsPatch,
} from "../lib/settings.ts";

export interface SettingsRouteContext {
  env: Record<string, string | undefined>;
  fetchImpl: FetchLike;
}

const TIMEOUT_MS = 8000;

async function readJson(req: Request): Promise<unknown> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    throw new ValidationError("Could not read request body");
  }
  if (!text.trim()) {
    throw new ValidationError("Request body is required");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
}

function parsePatch(body: unknown): SettingsPatch {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("Settings body must be a JSON object");
  }
  const obj = body as Record<string, unknown>;
  const patch: SettingsPatch = {};
  for (const field of FIELD_NAMES) {
    const value = obj[field];
    if (value !== undefined) {
      if (typeof value !== "string") {
        throw new ValidationError(`${field} must be a string`);
      }
      patch[field] = value;
    }
  }
  if (obj.clear !== undefined) {
    if (
      !obj.clear ||
      typeof obj.clear !== "object" ||
      Array.isArray(obj.clear)
    ) {
      throw new ValidationError("clear must be an object of boolean flags");
    }
    const clearObj = obj.clear as Record<string, unknown>;
    const clear: Partial<Record<FieldName, boolean>> = {};
    for (const field of FIELD_NAMES) {
      const flag = clearObj[field];
      if (flag !== undefined) {
        if (typeof flag !== "boolean") {
          throw new ValidationError(`clear.${field} must be a boolean`);
        }
        clear[field] = flag;
      }
    }
    patch.clear = clear;
  }
  return patch;
}

function extractCookie(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const first = setCookie.split(";")[0]?.trim();
  if (!first || !first.includes("=")) return null;
  return first;
}

function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

async function testTmdb(ctx: SettingsRouteContext): Promise<Response> {
  const resolved = resolveSettings({ env: ctx.env });
  const credential = resolved.tmdbCredential;
  if (!credential) {
    return errorResponse(
      503,
      "tmdb_not_configured",
      "TMDB credential is not configured. Add a v3 API key or v4 Read Access Token in Settings.",
    );
  }

  const url = new URL("https://api.themoviedb.org/3/configuration");
  const headers: Record<string, string> = { accept: "application/json" };
  if (credential.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${credential}`;
  } else {
    url.searchParams.set("api_key", credential);
  }

  let res: Response;
  try {
    res = await ctx.fetchImpl(url.toString(), {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return errorResponse(
      502,
      "tmdb_unreachable",
      isTimeoutError(err)
        ? "TMDB request timed out. Check the server's network connection and try again."
        : "Could not reach TMDB. Check the server's network connection and try again.",
    );
  }

  if (res.status === 401 || res.status === 403) {
    return errorResponse(
      401,
      "tmdb_auth_failed",
      `TMDB rejected the credential (HTTP ${res.status}). Check the API key or Read Access Token in Settings.`,
    );
  }
  if (!res.ok) {
    return errorResponse(
      502,
      "tmdb_error",
      `TMDB returned HTTP ${res.status}.`,
    );
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // A 2xx without JSON still proves the endpoint responded.
  }
  const images = (data as { images?: { secure_base_url?: unknown; base_url?: unknown } } | null)
    ?.images;
  const baseUrl =
    typeof images?.secure_base_url === "string"
      ? images.secure_base_url
      : typeof images?.base_url === "string"
        ? images.base_url
        : undefined;
  const diagnostics = [`TMDB configuration endpoint responded (HTTP ${res.status})`];
  if (baseUrl) diagnostics.push(`Image base URL: ${baseUrl}`);

  return jsonResponse({
    ok: true,
    service: "tmdb",
    message: "TMDB connection OK",
    diagnostics,
  });
}

async function testQbt(ctx: SettingsRouteContext): Promise<Response> {
  const resolved = resolveSettings({ env: ctx.env });
  const baseUrl = guardBaseUrl(resolved.qbtUrl);
  const hasApiKey = Boolean(resolved.qbtApiKey);
  const hasLogin = Boolean(resolved.qbtUsername && resolved.qbtPassword);
  if (!hasApiKey && !hasLogin) {
    return errorResponse(
      503,
      "qbt_not_configured",
      "qBittorrent credentials are not configured. Add an API key or a username and password in Settings.",
    );
  }

  const commonHeaders: Record<string, string> = {
    accept: "application/json",
    Referer: baseUrl,
    Origin: baseUrl,
  };

  if (hasApiKey) {
    commonHeaders.Authorization = `Bearer ${resolved.qbtApiKey}`;
  } else {
    let loginRes: Response;
    try {
      loginRes = await ctx.fetchImpl(`${baseUrl}/api/v2/auth/login`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          Referer: baseUrl,
          Origin: baseUrl,
        },
        body: new URLSearchParams({
          username: resolved.qbtUsername ?? "",
          password: resolved.qbtPassword ?? "",
        }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      return errorResponse(
        502,
        "qbt_unreachable",
        isTimeoutError(err)
          ? "qBittorrent request timed out. Check that qBittorrent is running and the URL is correct."
          : "Could not reach qBittorrent. Check that qBittorrent is running and the URL in Settings is correct.",
      );
    }

    if (loginRes.status === 401 || loginRes.status === 403) {
      return errorResponse(
        401,
        "qbt_auth_failed",
        `qBittorrent rejected the username or password (HTTP ${loginRes.status}).`,
      );
    }
    if (!loginRes.ok) {
      return errorResponse(
        502,
        "qbt_error",
        `qBittorrent login returned HTTP ${loginRes.status}.`,
      );
    }
    let loginText = "";
    try {
      loginText = (await loginRes.text()).trim();
    } catch {
      // ignore body read errors
    }
    if (/^fails\.?$/i.test(loginText)) {
      return errorResponse(
        401,
        "qbt_auth_failed",
        "qBittorrent rejected the username or password.",
      );
    }
    const cookie = extractCookie(loginRes.headers.get("set-cookie"));
    if (!cookie) {
      return errorResponse(
        401,
        "qbt_auth_failed",
        "qBittorrent login did not return a session cookie.",
      );
    }
    commonHeaders.Cookie = cookie;
  }

  let versionRes: Response;
  let pluginsRes: Response;
  try {
    [versionRes, pluginsRes] = await Promise.all([
      ctx.fetchImpl(`${baseUrl}/api/v2/app/version`, {
        method: "GET",
        headers: commonHeaders,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
      ctx.fetchImpl(`${baseUrl}/api/v2/search/plugins`, {
        method: "GET",
        headers: commonHeaders,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    ]);
  } catch (err) {
    return errorResponse(
      502,
      "qbt_unreachable",
      isTimeoutError(err)
        ? "qBittorrent request timed out. Check that qBittorrent is running and the URL is correct."
        : "Could not reach qBittorrent. Check that qBittorrent is running and the URL in Settings is correct.",
    );
  }

  if (versionRes.status === 401 || versionRes.status === 403) {
    return errorResponse(
      403,
      "qbt_auth_failed",
      `qBittorrent rejected the credentials (HTTP ${versionRes.status}).`,
    );
  }
  if (!versionRes.ok) {
    return errorResponse(
      502,
      "qbt_error",
      `qBittorrent version endpoint returned HTTP ${versionRes.status}.`,
    );
  }
  if (!pluginsRes.ok) {
    return errorResponse(
      502,
      "qbt_error",
      `qBittorrent search plugins endpoint returned HTTP ${pluginsRes.status}.`,
    );
  }

  let version = "";
  try {
    version = (await versionRes.text()).trim();
  } catch {
    version = "";
  }

  let pluginsData: unknown;
  try {
    pluginsData = await pluginsRes.json();
  } catch {
    return errorResponse(
      502,
      "qbt_error",
      "qBittorrent returned an invalid search plugins response.",
    );
  }
  if (!Array.isArray(pluginsData)) {
    return errorResponse(
      502,
      "qbt_error",
      "qBittorrent returned an unexpected search plugins response.",
    );
  }

  const total = pluginsData.length;
  const enabled = pluginsData.filter(
    (plugin) =>
      plugin !== null &&
      typeof plugin === "object" &&
      (plugin as { enabled?: unknown }).enabled === true,
  ).length;
  const searchReady = enabled > 0;

  const diagnostics = [
    `qBittorrent ${version || "unknown version"}`,
    `${enabled} of ${total} search plugins enabled`,
  ];
  if (!searchReady) {
    diagnostics.push(
      "No enabled search plugins: qBittorrent search needs Python and at least one enabled search plugin. Homedroid's qBittorrent module ships neither — install Python and a search plugin in the qBittorrent Web UI or via the Torrents page install helper.",
    );
  } else {
    diagnostics.push("Search engine has at least one enabled plugin");
  }

  const message = searchReady
    ? `Connected to qBittorrent ${version || "server"} with ${enabled} enabled search plugin${enabled === 1 ? "" : "s"}`
    : `Connected to qBittorrent ${version || "server"}, but no enabled search plugins were found`;

  return jsonResponse({
    ok: true,
    service: "qbt",
    message,
    version,
    plugins: { total, enabled },
    searchReady,
    diagnostics,
  });
}

export async function handleSettings(
  req: Request,
  ctx: SettingsRouteContext,
): Promise<Response> {
  try {
    const url = new URL(req.url);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();
    const storeOpts = { env: ctx.env };

    if (pathname === "/api/settings") {
      if (method === "GET") {
        return jsonResponse(maskedView(storeOpts));
      }
      if (method === "PUT") {
        const body = await readJson(req);
        const patch = parsePatch(body);
        saveSettings(patch, storeOpts);
        return jsonResponse(maskedView(storeOpts));
      }
      return errorResponse(405, "method_not_allowed", "Method not allowed");
    }

    if (pathname === "/api/settings/test") {
      if (method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Method not allowed");
      }
      const body = await readJson(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ValidationError("Body must be a JSON object");
      }
      const service = (body as { service?: unknown }).service;
      if (service === "tmdb") return await testTmdb(ctx);
      if (service === "qbt") return await testQbt(ctx);
      throw new ValidationError('service must be "tmdb" or "qbt"');
    }

    return errorResponse(404, "not_found", "API route not found");
  } catch (err) {
    return toErrorResponse(err);
  }
}
