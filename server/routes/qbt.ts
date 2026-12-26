import { ValidationError, toErrorResponse } from "../lib/errors.ts";
import { errorResponse, jsonResponse, type FetchLike } from "../lib/http.ts";
import { filterAndRank } from "../lib/match.ts";
import { resolveSettings } from "../lib/settings.ts";
import { QbtClient, resolvePluginName } from "../lib/qbt.ts";

export interface QbtRouteContext {
  env: Record<string, string | undefined>;
  fetchImpl: FetchLike;
  timeoutMs?: number;
  pollIntervalMs?: number;
  searchTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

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

async function readJsonObject(req: Request): Promise<Record<string, unknown>> {
  const body = await readJson(req);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("Request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function parseRequiredString(
  value: unknown,
  name: string,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    throw new ValidationError(`${name} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new ValidationError(`${name} is required`);
  }
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${name} must be ${maxLength} characters or fewer`);
  }
  return trimmed;
}

function parseOptionalInt(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  let parsed: number;
  if (typeof value === "number") {
    if (!Number.isInteger(value)) {
      throw new ValidationError(`${name} must be an integer`);
    }
    parsed = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    if (!/^-?\d+$/.test(trimmed)) {
      throw new ValidationError(`${name} must be an integer`);
    }
    parsed = Number(trimmed);
  } else {
    throw new ValidationError(`${name} must be an integer`);
  }
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ValidationError(`${name} must be between ${min} and ${max}`);
  }
  return parsed;
}

function decodeSegment(raw: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new ValidationError("Invalid path encoding");
  }
  if (
    decoded === "" ||
    decoded.includes("/") ||
    decoded.includes("\\") ||
    decoded.includes("\0")
  ) {
    throw new ValidationError("Invalid path segment");
  }
  return decoded;
}

function makeClient(ctx: QbtRouteContext): QbtClient {
  const resolved = resolveSettings({ env: ctx.env });
  return new QbtClient({
    baseUrl: resolved.qbtUrl,
    apiKey: resolved.qbtApiKey,
    username: resolved.qbtUsername,
    password: resolved.qbtPassword,
    fetchImpl: ctx.fetchImpl,
    timeoutMs: ctx.timeoutMs,
    pollIntervalMs: ctx.pollIntervalMs,
    searchTimeoutMs: ctx.searchTimeoutMs,
    sleep: ctx.sleep,
    now: ctx.now,
  });
}

async function handleSearch(req: Request, ctx: QbtRouteContext): Promise<Response> {
  const body = await readJsonObject(req);
  const query = parseRequiredString(body.query, "query", 300);
  const matchTitle = parseRequiredString(body.matchTitle, "matchTitle", 300);
  const year = parseOptionalInt(body.year, "year", 1870, 2100);
  const season = parseOptionalInt(body.season, "season", 0, 1000);

  // R11.3: optional single-plugin scoping; empty means "all enabled plugins".
  let plugin: string | undefined;
  if (body.plugin !== undefined && body.plugin !== null) {
    if (typeof body.plugin !== "string") {
      throw new ValidationError("plugin must be a string");
    }
    const trimmed = body.plugin.trim();
    if (trimmed !== "") plugin = trimmed;
  }

  const client = makeClient(ctx);
  const outcome = await client.search(query, { plugin });
  const mapped = outcome.results.map((row) => ({
    ...row,
    pluginName: resolvePluginName(row, outcome.plugins),
  }));
  const results = filterAndRank(mapped, {
    title: matchTitle,
    year,
    season,
  });
  return jsonResponse({
    results,
    totalRaw: outcome.results.length,
    partial: outcome.partial,
    pattern: query,
  });
}

async function handleDownload(req: Request, ctx: QbtRouteContext): Promise<Response> {
  const body = await readJsonObject(req);
  if (typeof body.fileUrl !== "string") {
    throw new ValidationError("fileUrl must be a string");
  }
  if (body.pluginName !== undefined && typeof body.pluginName !== "string") {
    throw new ValidationError("pluginName must be a string");
  }
  const client = makeClient(ctx);
  const result = await client.download(body.fileUrl, body.pluginName);
  return jsonResponse(result);
}

async function handleTorrents(ctx: QbtRouteContext): Promise<Response> {
  const client = makeClient(ctx);
  const [torrents, transfer] = await Promise.all([
    client.torrents(),
    client.transferInfo(),
  ]);
  return jsonResponse({ torrents, transfer });
}

async function handleTorrentAction(
  hashRaw: string,
  actionRaw: string,
  ctx: QbtRouteContext,
): Promise<Response> {
  const hash = decodeSegment(hashRaw);
  const action = decodeSegment(actionRaw);
  if (action !== "pause" && action !== "resume") {
    throw new ValidationError('action must be "pause" or "resume"');
  }
  const client = makeClient(ctx);
  if (action === "pause") {
    await client.pause(hash);
  } else {
    await client.resume(hash);
  }
  return jsonResponse({ ok: true, hash, action });
}

async function handlePlugins(ctx: QbtRouteContext): Promise<Response> {
  const client = makeClient(ctx);
  const plugins = await client.plugins();
  return jsonResponse({
    plugins,
    total: plugins.length,
    enabled: plugins.filter((plugin) => plugin.enabled).length,
  });
}

async function handlePluginInstall(
  req: Request,
  ctx: QbtRouteContext,
): Promise<Response> {
  const body = await readJsonObject(req);
  if (typeof body.url !== "string") {
    throw new ValidationError("url must be a string");
  }
  if (body.url.trim() === "") {
    throw new ValidationError("url is required");
  }
  const client = makeClient(ctx);
  await client.installPlugin(body.url);
  return jsonResponse({ ok: true, message: "Search plugin installed" });
}

export async function handleQbt(
  req: Request,
  ctx: QbtRouteContext,
): Promise<Response> {
  try {
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      throw new ValidationError("Invalid request URL");
    }
    const method = req.method.toUpperCase();
    const prefix = "/api/qbt/";
    if (!url.pathname.startsWith(prefix)) {
      return errorResponse(404, "not_found", "API route not found");
    }
    const rest = url.pathname.slice(prefix.length);
    if (rest === "" || rest.endsWith("/")) {
      return errorResponse(404, "not_found", "API route not found");
    }
    const rawSegments = rest.split("/");

    if (rawSegments.length === 1) {
      const resource = decodeSegment(rawSegments[0]!);
      if (resource === "search") {
        if (method !== "POST") {
          return errorResponse(405, "method_not_allowed", "Method not allowed");
        }
        return await handleSearch(req, ctx);
      }
      if (resource === "download") {
        if (method !== "POST") {
          return errorResponse(405, "method_not_allowed", "Method not allowed");
        }
        return await handleDownload(req, ctx);
      }
      if (resource === "torrents") {
        if (method !== "GET") {
          return errorResponse(405, "method_not_allowed", "Method not allowed");
        }
        return await handleTorrents(ctx);
      }
      if (resource === "plugins") {
        if (method !== "GET") {
          return errorResponse(405, "method_not_allowed", "Method not allowed");
        }
        return await handlePlugins(ctx);
      }
      return errorResponse(404, "not_found", "API route not found");
    }

    if (rawSegments.length === 2) {
      const resource = decodeSegment(rawSegments[0]!);
      const second = decodeSegment(rawSegments[1]!);
      if (resource === "plugins" && second === "install") {
        if (method !== "POST") {
          return errorResponse(405, "method_not_allowed", "Method not allowed");
        }
        return await handlePluginInstall(req, ctx);
      }
      return errorResponse(404, "not_found", "API route not found");
    }

    if (rawSegments.length === 3) {
      const resource = decodeSegment(rawSegments[0]!);
      if (resource !== "torrents") {
        return errorResponse(404, "not_found", "API route not found");
      }
      if (method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Method not allowed");
      }
      return await handleTorrentAction(rawSegments[1]!, rawSegments[2]!, ctx);
    }

    return errorResponse(404, "not_found", "API route not found");
  } catch (err) {
    return toErrorResponse(err);
  }
}
