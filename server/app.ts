import { statSync } from "node:fs";
import path from "node:path";
import { handleQbt } from "./routes/qbt.ts";
import { handleSettings } from "./routes/settings.ts";
import { handleTmdb } from "./routes/tmdb.ts";
import { handleWatchlist } from "./routes/watchlist.ts";
import type { TtlCache } from "./lib/cache.ts";
import type { FetchLike } from "./lib/http.ts";
import type { TmdbRetryOptions } from "./lib/tmdb.ts";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8787;

export interface ServerConfig {
  host: string;
  port: number;
}

export interface HandleOptions {
  publicDir: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  tmdbCache?: TtlCache<unknown>;
  tmdbTimeoutMs?: number;
  tmdbRetry?: TmdbRetryOptions;
  qbtTimeoutMs?: number;
  qbtPollIntervalMs?: number;
  qbtSearchTimeoutMs?: number;
  qbtSleep?: (ms: number) => Promise<void>;
  qbtNow?: () => number;
  watchlistFilePath?: string;
  watchlistNow?: () => Date;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
): Response {
  return jsonResponse({ error: { code, message } }, status);
}

export function resolveServerConfig(
  env: Record<string, string | undefined> = process.env,
): ServerConfig {
  const host = env.HOST?.trim() || DEFAULT_HOST;
  let port = DEFAULT_PORT;
  const rawPort = env.PORT;
  if (rawPort !== undefined && /^\d+$/.test(rawPort)) {
    const parsed = Number(rawPort);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      port = parsed;
    }
  }
  return { host, port };
}

/**
 * Resolve a URL pathname to a file path inside `publicDir`.
 * Returns null for traversal sequences, null bytes, backslashes and any path
 * that would escape `publicDir`.
 */
export function resolveStaticPath(
  publicDir: string,
  pathname: string,
): string | null {
  if (typeof pathname !== "string") return null;
  if (pathname.includes("\0") || pathname.includes("\\")) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;

  const stripped = decoded.replace(/^\/+/, "");
  const segments = stripped.split("/");
  if (segments.some((segment) => segment === "..")) return null;

  const root = path.resolve(publicDir);
  let candidate = path.resolve(root, stripped);
  if (stripped === "" || decoded.endsWith("/")) {
    candidate = path.resolve(candidate, "index.html");
  }

  const rel = path.relative(root, candidate);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return candidate;
}

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function serveFile(filePath: string, method: string): Response {
  const headers = {
    "content-type": contentTypeFor(filePath),
    "cache-control": "no-cache",
  };
  if (method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  return new Response(Bun.file(filePath), { status: 200, headers });
}

function serveSpaFallback(publicDir: string, method: string): Response {
  const indexPath = path.resolve(publicDir, "index.html");
  if (!isFile(indexPath)) {
    return errorResponse(404, "not_found", "index.html not found");
  }
  return serveFile(indexPath, method);
}

export async function handleRequest(
  req: Request,
  opts: HandleOptions,
): Promise<Response> {
  const publicDir = path.resolve(opts.publicDir);

  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return errorResponse(400, "bad_request", "Invalid request URL");
  }

  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    if (pathname === "/api/health") {
      if (method === "GET" || method === "HEAD") {
        return jsonResponse({ ok: true });
      }
      return errorResponse(405, "method_not_allowed", "Method not allowed");
    }
    if (pathname === "/api/settings" || pathname === "/api/settings/test") {
      return handleSettings(req, {
        env: opts.env ?? process.env,
        fetchImpl: opts.fetchImpl ?? ((input, init) => fetch(input, init)),
        retry: opts.tmdbRetry,
      });
    }
    if (pathname === "/api/tmdb" || pathname.startsWith("/api/tmdb/")) {
      return handleTmdb(req, {
        env: opts.env ?? process.env,
        fetchImpl: opts.fetchImpl ?? ((input, init) => fetch(input, init)),
        cache: opts.tmdbCache,
        timeoutMs: opts.tmdbTimeoutMs,
        retry: opts.tmdbRetry,
      });
    }
    if (pathname === "/api/qbt" || pathname.startsWith("/api/qbt/")) {
      return handleQbt(req, {
        env: opts.env ?? process.env,
        fetchImpl: opts.fetchImpl ?? ((input, init) => fetch(input, init)),
        timeoutMs: opts.qbtTimeoutMs,
        pollIntervalMs: opts.qbtPollIntervalMs,
        searchTimeoutMs: opts.qbtSearchTimeoutMs,
        sleep: opts.qbtSleep,
        now: opts.qbtNow,
      });
    }
    if (pathname === "/api/watchlist" || pathname.startsWith("/api/watchlist/")) {
      return handleWatchlist(req, {
        env: opts.env ?? process.env,
        filePath: opts.watchlistFilePath,
        now: opts.watchlistNow,
      });
    }
    return errorResponse(404, "not_found", "API route not found");
  }

  if (method !== "GET" && method !== "HEAD") {
    return errorResponse(405, "method_not_allowed", "Method not allowed");
  }

  const resolved = resolveStaticPath(publicDir, pathname);
  if (resolved === null) {
    return errorResponse(400, "bad_request", "Invalid path");
  }

  if (isFile(resolved)) {
    return serveFile(resolved, method);
  }

  const lastSegment = pathname.split("/").pop() ?? "";
  if (path.extname(lastSegment) !== "") {
    return errorResponse(404, "not_found", "Not found");
  }

  return serveSpaFallback(publicDir, method);
}
