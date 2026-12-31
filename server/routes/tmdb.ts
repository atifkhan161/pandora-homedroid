import { ValidationError, toErrorResponse } from "../lib/errors.ts";
import { errorResponse, jsonResponse, type FetchLike } from "../lib/http.ts";
import { TtlCache } from "../lib/cache.ts";
import {
  MOVIE_DISCOVER_PARAMS,
  MOVIE_FILTERS,
  TV_DISCOVER_PARAMS,
  TV_FILTERS,
  TmdbClient,
  isMediaType,
  isSearchType,
  type MediaType,
  type TmdbRetryOptions,
} from "../lib/tmdb.ts";
import { resolveSettings } from "../lib/settings.ts";

export interface TmdbRouteContext {
  env: Record<string, string | undefined>;
  fetchImpl: FetchLike;
  cache?: TtlCache<unknown>;
  timeoutMs?: number;
  retry?: TmdbRetryOptions;
}

// One process-wide cache so repeated browser requests hit it across route calls.
const sharedCache = new TtlCache<unknown>();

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

function assertAllowedQuery(url: URL, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (!allowedSet.has(key)) {
      throw new ValidationError(`Query parameter "${key}" is not allowed`);
    }
    if (seen.has(key)) {
      throw new ValidationError(`Query parameter "${key}" appears more than once`);
    }
    seen.add(key);
  }
}

function assertNoQuery(url: URL): void {
  if ([...url.searchParams.keys()].length > 0) {
    throw new ValidationError("Query parameters are not allowed on this route");
  }
}

function collectQuery(url: URL): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    params[key] = value;
  }
  return params;
}

async function listRoute(
  client: TmdbClient,
  type: MediaType,
  filter: string,
  url: URL,
): Promise<Response> {
  const filters: Record<string, string> = type === "movie" ? MOVIE_FILTERS : TV_FILTERS;
  if (!Object.prototype.hasOwnProperty.call(filters, filter)) {
    throw new ValidationError(`Unknown ${type} filter: ${filter}`);
  }
  const allowed =
    filter === "discover"
      ? type === "movie"
        ? MOVIE_DISCOVER_PARAMS
        : TV_DISCOVER_PARAMS
      : (["page"] as const);
  assertAllowedQuery(url, allowed);
  const result = await client.list(type, filter, collectQuery(url));
  return jsonResponse(result);
}

async function searchRoute(client: TmdbClient, url: URL): Promise<Response> {
  assertAllowedQuery(url, ["type", "query", "page"]);
  const type = url.searchParams.get("type");
  if (!isSearchType(type)) {
    throw new ValidationError('type must be "movie", "tv", or "person"');
  }
  const query = url.searchParams.get("query");
  if (query === null) {
    throw new ValidationError("query is required");
  }
  const page = url.searchParams.get("page") ?? "1";
  const result = await client.search(type, query, page);
  return jsonResponse(result);
}

export async function handleTmdb(
  req: Request,
  ctx: TmdbRouteContext,
): Promise<Response> {
  try {
    const method = req.method.toUpperCase();
    if (method !== "GET") {
      return errorResponse(405, "method_not_allowed", "Method not allowed");
    }

    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      throw new ValidationError("Invalid request URL");
    }

    const prefix = "/api/tmdb/";
    if (!url.pathname.startsWith(prefix)) {
      return errorResponse(404, "not_found", "API route not found");
    }
    const rest = url.pathname.slice(prefix.length);
    if (rest === "" || rest.endsWith("/")) {
      return errorResponse(404, "not_found", "API route not found");
    }
    const segments = rest.split("/").map(decodeSegment);

    const resolvedSettings = resolveSettings({ env: ctx.env });
    const credential = resolvedSettings.tmdbCredential;
    const retry: TmdbRetryOptions = { ...ctx.retry };
    if (ctx.timeoutMs !== undefined) retry.timeoutMs = ctx.timeoutMs;
    const client = new TmdbClient({
      credential,
      fetchImpl: ctx.fetchImpl,
      cache: ctx.cache ?? sharedCache,
      ...retry,
    });

    if (segments.length === 1) {
      if (segments[0] === "search") {
        return await searchRoute(client, url);
      }
      return errorResponse(404, "not_found", "API route not found");
    }

    if (segments.length === 3) {
      const [resource, id, sub] = segments as [string, string, string];
      if ((resource === "movie" || resource === "tv") && sub === "recommendations") {
        assertNoQuery(url);
        const recs = await client.recommendations(resource, id);
        return jsonResponse(recs);
      }
      if ((resource === "movie" || resource === "tv") && sub === "watch-providers") {
        assertAllowedQuery(url, ["region"]);
        const region = url.searchParams.get("region") ?? resolvedSettings.watchRegion;
        const providers = await client.watchProviders(resource, id, region);
        return jsonResponse(providers);
      }
      return errorResponse(404, "not_found", "API route not found");
    }

    if (segments.length === 4) {
      const [resource, id, sub, num] = segments as [string, string, string, string];
      if (resource === "tv" && sub === "season") {
        assertNoQuery(url);
        const season = await client.season(id, num);
        return jsonResponse(season);
      }
      return errorResponse(404, "not_found", "API route not found");
    }

    if (segments.length !== 2) {
      return errorResponse(404, "not_found", "API route not found");
    }

    const [resource, value] = segments as [string, string];

    if (resource === "movies") {
      return await listRoute(client, "movie", value, url);
    }
    if (resource === "movie") {
      assertNoQuery(url);
      const details = await client.details("movie", value);
      return jsonResponse(details);
    }
    if (resource === "tv") {
      if (/^\d+$/.test(value)) {
        assertNoQuery(url);
        const details = await client.details("tv", value);
        return jsonResponse(details);
      }
      return await listRoute(client, "tv", value, url);
    }
    if (resource === "person") {
      assertNoQuery(url);
      const person = await client.person(value);
      return jsonResponse(person);
    }
    if (resource === "collection") {
      assertNoQuery(url);
      const collection = await client.collection(value);
      return jsonResponse(collection);
    }
    if (resource === "genres") {
      assertNoQuery(url);
      if (!isMediaType(value)) {
        throw new ValidationError('type must be "movie" or "tv"');
      }
      const genres = await client.genres(value);
      return jsonResponse(genres);
    }

    return errorResponse(404, "not_found", "API route not found");
  } catch (err) {
    return toErrorResponse(err);
  }
}
