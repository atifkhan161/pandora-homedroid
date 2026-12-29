import { ValidationError, toErrorResponse } from "../lib/errors.ts";
import { errorResponse, jsonResponse } from "../lib/http.ts";
import {
  getWatchlistEntry,
  listWatchlist,
  parseMediaType,
  parseWatchlistId,
  removeWatchlistEntry,
  upsertWatchlistEntry,
  type WatchlistStoreOptions,
} from "../lib/watchlist.ts";

export interface WatchlistRouteContext {
  env: Record<string, string | undefined>;
  filePath?: string;
  now?: () => Date;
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

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function parsePathId(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new ValidationError("id must be a positive integer");
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ValidationError("id must be a positive integer");
  }
  return id;
}

export async function handleWatchlist(
  req: Request,
  ctx: WatchlistRouteContext,
): Promise<Response> {
  try {
    const url = new URL(req.url);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();
    const storeOpts: WatchlistStoreOptions = {
      env: ctx.env,
      filePath: ctx.filePath,
      now: ctx.now,
    };

    if (pathname === "/api/watchlist") {
      if (method !== "GET") {
        return errorResponse(405, "method_not_allowed", "Method not allowed");
      }
      return jsonResponse({ items: listWatchlist(storeOpts) });
    }

    if (!pathname.startsWith("/api/watchlist/")) {
      return errorResponse(404, "not_found", "API route not found");
    }

    const rawSegments = pathname.slice("/api/watchlist/".length).split("/");
    if (
      rawSegments.length !== 2 ||
      rawSegments.some((segment) => segment === "")
    ) {
      return errorResponse(404, "not_found", "API route not found");
    }

    if (method !== "GET" && method !== "PUT" && method !== "DELETE") {
      return errorResponse(405, "method_not_allowed", "Method not allowed");
    }

    const mediaTypeRaw = decodeSegment(rawSegments[0]!);
    const idRaw = decodeSegment(rawSegments[1]!);
    if (mediaTypeRaw === null || idRaw === null) {
      throw new ValidationError("Invalid watchlist path");
    }
    const mediaType = parseMediaType(mediaTypeRaw);
    const id: number = parsePathId(idRaw);
    parseWatchlistId(id);

    if (method === "GET") {
      const item = getWatchlistEntry(mediaType, id, storeOpts);
      return item
        ? jsonResponse({ saved: true, item })
        : jsonResponse({ saved: false });
    }

    if (method === "PUT") {
      const body = await readJson(req);
      const result = upsertWatchlistEntry(mediaType, id, body, storeOpts);
      return jsonResponse(result);
    }

    const result = removeWatchlistEntry(mediaType, id, storeOpts);
    return jsonResponse(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
