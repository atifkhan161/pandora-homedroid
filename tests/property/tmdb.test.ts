import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { handleRequest } from "../../server/app.ts";
import { TtlCache } from "../../server/lib/cache.ts";
import type { FetchLike } from "../../server/lib/http.ts";
import {
  MOVIE_FILTERS,
  TMDB_GENRES_TTL_MS,
  TMDB_LIST_TTL_MS,
  TMDB_MAX_RETRIES,
  TV_FILTERS,
  TmdbClient,
  TmdbError,
  listPath,
  normalizeCard,
  normalizeList,
  tmdbAuth,
  type MediaType,
  type TmdbRetryOptions,
} from "../../server/lib/tmdb.ts";

import path from "node:path";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const publicDir = path.join(repoRoot, "public");

let envCounter = 0;
function emptyEnv(extra: Record<string, string> = {}): Record<string, string> {
  envCounter += 1;
  return {
    PANDORA_DATA_DIR: `/tmp/pandora-tmdb-test-${process.pid}-${envCounter}-missing`,
    ...extra,
  };
}

interface RecordedCall {
  url: URL;
  init?: RequestInit;
  headers: Headers;
}

function captureFetch(
  responder: (url: URL, init?: RequestInit) => Response | Promise<Response>,
): { calls: RecordedCall[]; fetchImpl: FetchLike } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(raw);
    calls.push({ url, init, headers: new Headers(init?.headers) });
    return await responder(url, init);
  };
  return { calls, fetchImpl };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function tmdbList(
  results: unknown[],
  meta: Record<string, unknown> = {},
): Response {
  return jsonResponse({
    page: 1,
    total_pages: 1,
    total_results: results.length,
    results,
    ...meta,
  });
}

async function readJsonBody(res: Response): Promise<any> {
  return (await res.json()) as any;
}

function getRequest(pathname: string): Request {
  return new Request(`http://localhost${pathname}`);
}

const FAST_RETRY: TmdbRetryOptions = {
  retryBaseDelayMs: 0,
  sleep: async () => {},
  random: () => 0,
};

async function callRoute(
  pathname: string,
  options: {
    env?: Record<string, string>;
    fetchImpl: FetchLike;
    cache?: TtlCache<unknown>;
    retry?: TmdbRetryOptions;
  },
): Promise<Response> {
  return handleRequest(getRequest(pathname), {
    publicDir,
    env: options.env ?? emptyEnv(),
    fetchImpl: options.fetchImpl,
    tmdbCache: options.cache ?? new TtlCache<unknown>(),
    tmdbRetry: options.retry ?? FAST_RETRY,
  });
}

// ---------- CP9 — auth selection (R3.1) ----------

describe("CP9 — TMDB auth selection (R3.1)", () => {
  test("CP9/R3.1: eyJ credentials send Bearer and never api_key", async () => {
    const suffixArb = fc.stringMatching(/^[A-Za-z0-9_-]{1,32}$/);
    await fc.assert(
      fc.asyncProperty(suffixArb, async (suffix) => {
        const credential = `eyJ${suffix}`;
        const { calls, fetchImpl } = captureFetch(() => tmdbList([]));
        const client = new TmdbClient({
          credential,
          fetchImpl,
          cache: new TtlCache<unknown>(),
        });
        await client.list("movie", "popular", { page: 1 });
        expect(calls.length).toBe(1);
        const call = calls[0]!;
        expect(call.url.hostname).toBe("api.themoviedb.org");
        expect(call.url.searchParams.has("api_key")).toBe(false);
        expect(call.headers.get("authorization")).toBe(`Bearer ${credential}`);
      }),
      { numRuns: 20 },
    );
  });

  test("CP9/R3.1: non-eyJ credentials send api_key and no Authorization", async () => {
    const keyArb = fc
      .stringMatching(/^[A-Za-z0-9_-]{0,28}$/)
      .map((suffix) => `v3key_${suffix}`);
    await fc.assert(
      fc.asyncProperty(keyArb, async (credential) => {
        const { calls, fetchImpl } = captureFetch(() => tmdbList([]));
        const client = new TmdbClient({
          credential,
          fetchImpl,
          cache: new TtlCache<unknown>(),
        });
        await client.list("movie", "popular", { page: 1 });
        expect(calls.length).toBe(1);
        const call = calls[0]!;
        expect(call.url.searchParams.get("api_key")).toBe(credential);
        expect(call.headers.get("authorization")).toBeNull();
      }),
      { numRuns: 20 },
    );
  });

  test("CP9/R3.1: tmdbAuth exposes only the selected auth mechanism", () => {
    expect(tmdbAuth("eyJhbGciOiJIUzI1NiJ9.payload.sig")).toEqual({
      headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig" },
      params: {},
    });
    expect(tmdbAuth("0123456789abcdef")).toEqual({
      headers: {},
      params: { api_key: "0123456789abcdef" },
    });
    expect(() => tmdbAuth("   ")).toThrow();
  });
});

// ---------- CP10 — allowlisted requests (R3.2, R3.3) ----------

describe("CP10 — allowlisted TMDB requests (R3.2, R3.3)", () => {
  test("CP10/R3.2: every allowed movies/TV filter maps to its allowlisted endpoint", () => {
    const specMovieFilters: Record<string, string> = {
      "trending-day": "/3/trending/movie/day",
      "trending-week": "/3/trending/movie/week",
      popular: "/3/movie/popular",
      "top-rated": "/3/movie/top_rated",
      "now-playing": "/3/movie/now_playing",
      upcoming: "/3/movie/upcoming",
      discover: "/3/discover/movie",
    };
    const specTvFilters: Record<string, string> = {
      "trending-day": "/3/trending/tv/day",
      "trending-week": "/3/trending/tv/week",
      popular: "/3/tv/popular",
      "top-rated": "/3/tv/top_rated",
      "on-the-air": "/3/tv/on_the_air",
      "airing-today": "/3/tv/airing_today",
      discover: "/3/discover/tv",
    };
    expect(MOVIE_FILTERS as Record<string, string>).toEqual(specMovieFilters);
    expect(TV_FILTERS as Record<string, string>).toEqual(specTvFilters);
    const cases: Array<[MediaType, string, string]> = [
      ...Object.entries(specMovieFilters).map(
        ([filter, upstream]) => ["movie", filter, upstream] as [MediaType, string, string],
      ),
      ...Object.entries(specTvFilters).map(
        ([filter, upstream]) => ["tv", filter, upstream] as [MediaType, string, string],
      ),
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...cases),
        fc.integer({ min: 1, max: 900 }),
        ([type, filter, upstream], page) => {
          const req = listPath(type, filter, { page });
          expect(req.path).toBe(upstream);
          expect(req.path.startsWith(`/3/`)).toBe(true);
          expect(req.params).toEqual({ page: String(Math.min(page, 500)) });
          expect(Object.keys(req.params)).toEqual(["page"]);
        },
      ),
      { numRuns: 50 },
    );
  });

  test("CP10/R3.3: discover forwards only allowlisted params for the media type", () => {
    const movieParamsArb = fc.record({
      with_genres: fc
        .array(fc.integer({ min: 1, max: 99999 }), { minLength: 1, maxLength: 3 })
        .map((ids) => ids.join(",")),
      primary_release_year: fc.integer({ min: 1900, max: 2030 }).map(String),
      "vote_average.gte": fc
        .integer({ min: 0, max: 100 })
        .map((n) => (n / 10).toFixed(1)),
      sort_by: fc.constantFrom(
        "popularity.desc",
        "vote_average.desc",
        "primary_release_date.desc",
      ),
      page: fc.integer({ min: 1, max: 800 }),
    });
    const tvParamsArb = fc.record({
      with_genres: fc
        .array(fc.integer({ min: 1, max: 99999 }), { minLength: 1, maxLength: 3 })
        .map((ids) => ids.join(",")),
      first_air_date_year: fc.integer({ min: 1900, max: 2030 }).map(String),
      "vote_average.gte": fc
        .integer({ min: 0, max: 100 })
        .map((n) => (n / 10).toFixed(1)),
      sort_by: fc.constantFrom(
        "popularity.desc",
        "vote_average.desc",
        "first_air_date.desc",
      ),
      page: fc.integer({ min: 1, max: 800 }),
    });

    fc.assert(
      fc.property(movieParamsArb, (params) => {
        const req = listPath("movie", "discover", params);
        expect(req.path).toBe("/3/discover/movie");
        expect(Object.keys(req.params).sort()).toEqual(
          [
            "page",
            "primary_release_year",
            "sort_by",
            "vote_average.gte",
            "with_genres",
          ].sort(),
        );
        expect(req.params.with_genres).toBe(params.with_genres);
        expect(req.params.primary_release_year).toBe(params.primary_release_year);
        expect(req.params["vote_average.gte"]).toBe(params["vote_average.gte"]);
        expect(req.params.sort_by).toBe(params.sort_by);
        expect(req.params.page).toBe(String(Math.min(params.page, 500)));
      }),
      { numRuns: 25 },
    );

    fc.assert(
      fc.property(tvParamsArb, (params) => {
        const req = listPath("tv", "discover", params);
        expect(req.path).toBe("/3/discover/tv");
        expect(Object.keys(req.params).sort()).toEqual(
          [
            "first_air_date_year",
            "page",
            "sort_by",
            "vote_average.gte",
            "with_genres",
          ].sort(),
        );
        expect(req.params.with_genres).toBe(params.with_genres);
        expect(req.params.first_air_date_year).toBe(params.first_air_date_year);
        expect(req.params["vote_average.gte"]).toBe(params["vote_average.gte"]);
        expect(req.params.sort_by).toBe(params.sort_by);
        expect(req.params.page).toBe(String(Math.min(params.page, 500)));
      }),
      { numRuns: 25 },
    );
  });

  test("CP10/R3.2/R3.3: unknown filters, types and params are rejected", () => {
    for (const [type, filter] of [
      ["movie", "popular"],
      ["tv", "popular"],
      ["movie", "discover"],
      ["tv", "discover"],
    ] as const) {
      expect(() => listPath(type, filter, { evil: "1" })).toThrow();
      expect(() => listPath(type, filter, { api_key: "leak" })).toThrow();
    }
    expect(() => listPath("movie", "popular", { with_genres: "28" })).toThrow();
    expect(() => listPath("movie", "discover", { first_air_date_year: "2024" })).toThrow();
    expect(() => listPath("tv", "discover", { primary_release_year: "2024" })).toThrow();
    expect(() => listPath("movie", "discover", { with_genres: "28 OR 1=1" })).toThrow();
    expect(() =>
      listPath("movie", "discover", { "vote_average.gte": "99" }),
    ).toThrow();
    expect(() =>
      listPath("movie", "discover", { sort_by: "revenue.desc; DROP" }),
    ).toThrow();
    expect(() => listPath("movie", "discover", { page: "0" })).toThrow();
    expect(() => listPath("movie", "discover", { page: "abc" })).toThrow();
    expect(() => listPath("movie", "nope" as any)).toThrow();
    expect(() => listPath("tv", "now-playing" as any)).toThrow();
    expect(() => listPath("person" as any, "popular")).toThrow();
  });

  test("CP10/R3.2: arbitrary extra query keys never reach an upstream URL", () => {
    const allowed = new Set([
      "page",
      "with_genres",
      "primary_release_year",
      "first_air_date_year",
      "vote_average.gte",
      "sort_by",
      "api_key",
    ]);
    const badKeyArb = fc
      .stringMatching(/^[a-z_]{1,16}$/)
      .filter((key) => !allowed.has(key));
    fc.assert(
      fc.property(badKeyArb, (key) => {
        expect(() => listPath("movie", "discover", { [key]: "1" })).toThrow();
      }),
      { numRuns: 30 },
    );
  });

});

// ---------- CP11 — normalization & cache (R3.4, R3.5) ----------

describe("CP11 — TMDB normalization, pagination and cache (R3.4, R3.5)", () => {
  const dateArb = fc.option(
    fc.tuple(
      fc.integer({ min: 1900, max: 2099 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 28 }),
    ).map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`),
    { nil: undefined },
  );
  const optionalStringArb = fc.option(
    fc.oneof(fc.string(), fc.constant(null)),
    { nil: undefined },
  );
  const optionalRatingArb = fc.option(
    fc.oneof(fc.integer({ min: 0, max: 10 }), fc.double({ min: 0, max: 10, noNaN: true })),
    { nil: undefined },
  );
  const rawCardArb = fc.oneof(
    fc.constant({}),
    fc.constant(null),
    fc.record({
      id: fc.oneof(fc.integer({ min: 0, max: 10_000_000 }), fc.constant(undefined)),
      title: optionalStringArb,
      name: optionalStringArb,
      original_title: optionalStringArb,
      original_name: optionalStringArb,
      poster_path: optionalStringArb,
      backdrop_path: optionalStringArb,
      release_date: dateArb,
      first_air_date: dateArb,
      vote_average: optionalRatingArb,
      overview: optionalStringArb,
    }),
  );

  test("CP11/R3.4: normalized cards always have the full card shape", () => {
    const expectedKeys = [
      "backdropPath",
      "id",
      "overview",
      "posterPath",
      "rating",
      "title",
      "year",
    ];
    fc.assert(
      fc.property(rawCardArb, fc.constantFrom("movie", "tv" as MediaType), (raw, type) => {
        const card = normalizeCard(raw, type);
        expect(Object.keys(card).sort()).toEqual(expectedKeys);
        expect(Number.isInteger(card.id)).toBe(true);
        expect(typeof card.title).toBe("string");
        expect(
          card.posterPath === null || typeof card.posterPath === "string",
        ).toBe(true);
        expect(
          card.backdropPath === null || typeof card.backdropPath === "string",
        ).toBe(true);
        expect(card.year === null || Number.isInteger(card.year)).toBe(true);
        expect(card.rating === null || typeof card.rating === "number").toBe(true);
        expect(typeof card.overview).toBe("string");
        const json = JSON.parse(JSON.stringify(card));
        expect(Object.keys(json).sort()).toEqual(expectedKeys);
      }),
      { numRuns: 60 },
    );
  });

  test("CP11/R3.4/R3.5: list normalization fills pagination meta and caps at 500", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.array(rawCardArb, { maxLength: 5 }),
        fc.constantFrom("movie", "tv" as MediaType),
        (rawTotalPages, rawTotalResults, rawResults, type) => {
          const list = normalizeList(
            {
              page: 999,
              total_pages: rawTotalPages,
              total_results: rawTotalResults,
              results: rawResults,
            },
            type,
          );
          expect(list.page).toBe(500);
          expect(list.totalPages).toBe(Math.min(rawTotalPages, 500));
          expect(list.totalResults).toBe(rawTotalResults);
          expect(list.results.length).toBe(rawResults.length);
          for (const card of list.results) {
            expect(Object.keys(card).sort()).toEqual([
              "backdropPath",
              "id",
              "overview",
              "posterPath",
              "rating",
              "title",
              "year",
            ]);
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  test("CP11/R3.5: cached lists perform no second upstream fetch", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 500 }),
        fc.constantFrom("movie", "tv" as MediaType),
        fc.constantFrom("popular", "top-rated", "trending-week"),
        async (page, type, filter) => {
          const { calls, fetchImpl } = captureFetch(() =>
            tmdbList(
              [
                {
                  id: 42,
                  title: "Cached",
                  name: "Cached",
                  poster_path: "/p.jpg",
                  backdrop_path: "/b.jpg",
                  release_date: "2024-05-01",
                  first_air_date: "2024-05-01",
                  vote_average: 8.1,
                  overview: "Cached card",
                },
              ],
              { page, total_pages: 3, total_results: 21 },
            ),
          );
          const client = new TmdbClient({
            credential: "cache-key-1234",
            fetchImpl,
            cache: new TtlCache<unknown>(),
          });
          const first = await client.list(type, filter, { page });
          const second = await client.list(type, filter, { page });
          expect(calls.length).toBe(1);
          expect(second).toEqual(first);
          expect(first.page).toBe(page);
          expect(first.totalPages).toBe(3);
          expect(first.results[0]!.title).toBe("Cached");
        },
      ),
      { numRuns: 15 },
    );
  });

  test("CP11/R3.5: page cap clamps upstream requests to 500", async () => {
    const { calls, fetchImpl } = captureFetch(() =>
      tmdbList([], { page: 500, total_pages: 9999, total_results: 0 }),
    );
    const client = new TmdbClient({
      credential: "cap-key-1234",
      fetchImpl,
      cache: new TtlCache<unknown>(),
    });
    const list = await client.list("movie", "popular", { page: 5000 });
    expect(list.page).toBe(500);
    expect(list.totalPages).toBe(500);
    expect(calls.length).toBe(1);
    expect(calls[0]!.url.searchParams.get("page")).toBe("500");
  });

  test("CP11/R3.5: list/details use 5 min TTL and genres use 1 h TTL", async () => {
    let now = 0;
    const detail = {
      id: 550,
      title: "Fight Club",
      release_date: "1999-10-15",
      vote_average: 8.4,
      overview: "x",
      genres: [],
      credits: { cast: [] },
      external_ids: {},
      videos: { results: [] },
    };
    const { calls: listCalls, fetchImpl: listFetch } = captureFetch(() =>
      tmdbList([{ id: 1, title: "A" }], { total_pages: 2 }),
    );
    const listCache = new TtlCache<unknown>(() => now);
    const listClient = new TmdbClient({
      credential: "ttl-list-key",
      fetchImpl: listFetch,
      cache: listCache,
    });
    await listClient.list("movie", "popular", { page: 1 });
    await listClient.list("movie", "popular", { page: 1 });
    expect(listCalls.length).toBe(1);
    now = TMDB_LIST_TTL_MS - 1;
    await listClient.list("movie", "popular", { page: 1 });
    expect(listCalls.length).toBe(1);
    now = TMDB_LIST_TTL_MS;
    await listClient.list("movie", "popular", { page: 1 });
    expect(listCalls.length).toBe(2);

    now = 0;
    const { calls: detailCalls, fetchImpl: detailFetch } = captureFetch(() =>
      jsonResponse(detail),
    );
    const detailClient = new TmdbClient({
      credential: "ttl-detail-key",
      fetchImpl: detailFetch,
      cache: new TtlCache<unknown>(() => now),
    });
    const firstDetail = await detailClient.details("movie", 550);
    const secondDetail = await detailClient.details("movie", 550);
    expect(detailCalls.length).toBe(1);
    expect(secondDetail).toEqual(firstDetail);
    expect(firstDetail.title).toBe("Fight Club");
    expect(firstDetail.runtime).toBeNull();
    now = TMDB_LIST_TTL_MS;
    await detailClient.details("movie", 550);
    expect(detailCalls.length).toBe(2);

    now = 0;
    const { calls: genreCalls, fetchImpl: genreFetch } = captureFetch(() =>
      jsonResponse({ genres: [{ id: 28, name: "Action" }] }),
    );
    const genreClient = new TmdbClient({
      credential: "ttl-genre-key",
      fetchImpl: genreFetch,
      cache: new TtlCache<unknown>(() => now),
    });
    await genreClient.genres("movie");
    await genreClient.genres("movie");
    expect(genreCalls.length).toBe(1);
    now = TMDB_GENRES_TTL_MS - 1;
    await genreClient.genres("movie");
    expect(genreCalls.length).toBe(1);
    now = TMDB_GENRES_TTL_MS;
    await genreClient.genres("movie");
    expect(genreCalls.length).toBe(2);
  });
});

// ---------- CP33 — transient retry (R3.7) ----------

describe("CP33 — TMDB transient retry (R3.7)", () => {
  const failureKinds = [
    "network",
    "timeout",
    "http500",
    "http502",
    "http503",
    "rate429",
    "cf403",
    "invalidJson",
  ] as const;
  type FailureKind = (typeof failureKinds)[number];

  function fail(kind: FailureKind): Response {
    switch (kind) {
      case "network":
        throw new TypeError("fetch failed");
      case "timeout": {
        const err = new Error("The operation timed out");
        err.name = "TimeoutError";
        throw err;
      }
      case "http500":
        return jsonResponse({}, 500);
      case "http502":
        return new Response("bad gateway", { status: 502 });
      case "http503":
        return new Response("service unavailable", { status: 503 });
      case "rate429":
        return new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "0.1" },
        });
      case "cf403":
        return new Response(
          "<html><body>403 ERROR The request could not be satisfied.</body></html>",
          { status: 403, headers: { "content-type": "text/html" } },
        );
      case "invalidJson":
        return new Response("not json", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
    }
  }

  test("CP33/R3.7: transient failures retry with bounded backoff and succeed within budget", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...failureKinds), {
          maxLength: TMDB_MAX_RETRIES,
        }),
        async (failures) => {
          let calls = 0;
          const delays: number[] = [];
          const fetchImpl: FetchLike = async () => {
            const kind = failures[calls];
            calls += 1;
            if (kind === undefined) {
              return tmdbList([{ id: 1, title: "Recovered" }]);
            }
            return fail(kind);
          };
          const client = new TmdbClient({
            credential: "retry-key-1234",
            fetchImpl,
            cache: new TtlCache<unknown>(),
            maxRetries: TMDB_MAX_RETRIES,
            retryBaseDelayMs: 300,
            retryMaxDelayMs: 2000,
            random: () => 0,
            sleep: async (ms) => {
              delays.push(ms);
            },
          });
          const list = await client.list("movie", "popular", { page: 1 });
          expect(list.results[0]?.title).toBe("Recovered");
          expect(calls).toBe(failures.length + 1);
          expect(delays.length).toBe(failures.length);
          for (const delay of delays) {
            expect(delay).toBeGreaterThanOrEqual(0);
            expect(delay).toBeLessThanOrEqual(2000);
          }
          if (delays.length === 2) {
            expect(delays[1]!).toBeGreaterThan(delays[0]!);
          }
          await client.list("movie", "popular", { page: 1 });
          expect(calls).toBe(failures.length + 1);
        },
      ),
      { numRuns: 30 },
    );
  });

  test("CP33/R3.7: retryable failures exhaust the budget without a credential error", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...failureKinds), async (kind) => {
        let calls = 0;
        const fetchImpl: FetchLike = async () => {
          calls += 1;
          return fail(kind);
        };
        const client = new TmdbClient({
          credential: "retry-exhaust-key",
          fetchImpl,
          cache: new TtlCache<unknown>(),
          maxRetries: 2,
          retryBaseDelayMs: 100,
          retryMaxDelayMs: 1000,
          random: () => 0,
          sleep: async () => {},
        });
        let caught: unknown;
        try {
          await client.list("movie", "popular", { page: 1 });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(TmdbError);
        const error = caught as TmdbError;
        expect(calls).toBe(3);
        if (kind === "network" || kind === "timeout") {
          expect(error.code).toBe("tmdb_unreachable");
        } else {
          expect(error.code).toBe("tmdb_error");
        }
        expect(error.status).toBe(502);
        expect(error.code).not.toBe("tmdb_auth_failed");
        expect(error.message.toLowerCase()).not.toContain("check the api key");
      }),
      { numRuns: 20 },
    );
  });

  test("CP33/R3.7: credential, forbidden-credential and not-found errors fetch once", async () => {
    const cases: Array<{
      response: () => Response;
      code: string;
      status: number;
    }> = [
      {
        response: () =>
          jsonResponse(
            { success: false, status_code: 7, status_message: "Invalid API key" },
            401,
          ),
        code: "tmdb_auth_failed",
        status: 401,
      },
      {
        response: () =>
          jsonResponse(
            {
              success: false,
              status_code: 10,
              status_message: "Suspended API key",
            },
            403,
          ),
        code: "tmdb_auth_failed",
        status: 401,
      },
      {
        response: () =>
          jsonResponse(
            {
              success: false,
              status_code: 34,
              status_message: "The resource you requested could not be found.",
            },
            404,
          ),
        code: "tmdb_not_found",
        status: 404,
      },
      {
        response: () => jsonResponse({ success: false, status_code: 5 }, 400),
        code: "tmdb_error",
        status: 502,
      },
    ];
    for (const item of cases) {
      let calls = 0;
      const client = new TmdbClient({
        credential: "never-retry-key-1234",
        fetchImpl: async () => {
          calls += 1;
          return item.response();
        },
        cache: new TtlCache<unknown>(),
        maxRetries: 2,
        retryBaseDelayMs: 100,
        retryMaxDelayMs: 1000,
        sleep: async () => {},
      });
      let caught: unknown;
      try {
        await client.details("movie", 550);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(TmdbError);
      const error = caught as TmdbError;
      expect(error.code).toBe(item.code);
      expect(error.status).toBe(item.status);
      expect(calls).toBe(1);
    }
  });

  test("CP33/R3.7: 429 honors Retry-After and caps it at the max backoff", async () => {
    const delays: number[] = [];
    let calls = 0;
    const client = new TmdbClient({
      credential: "rate-key-1234",
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("rate limited", {
            status: 429,
            headers: { "retry-after": "1" },
          });
        }
        return tmdbList([{ id: 7, title: "After backoff" }]);
      },
      cache: new TtlCache<unknown>(),
      maxRetries: 2,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 500,
      random: () => 0,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    const list = await client.list("movie", "popular", { page: 1 });
    expect(list.results[0]?.title).toBe("After backoff");
    expect(calls).toBe(2);
    expect(delays).toEqual([500]);
  });

  test("CP33/R3.7: a transient CloudFront 403 retries and lists movies without an auth error", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      if (calls === 1) return fail("cf403");
      return tmdbList([{ id: 42, title: "Recovered" }]);
    };
    const res = await callRoute("/api/tmdb/movies/popular", {
      env: emptyEnv({ TMDB_API_KEY: "cf-key-1234" }),
      fetchImpl,
      retry: {
        retryBaseDelayMs: 0,
        sleep: async () => {},
        random: () => 0,
      },
    });
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body.results[0].title).toBe("Recovered");
    expect(calls).toBe(2);
  });
});

// ---------- Routes with stubbed fetch ----------

describe("TMDB routes with stubbed fetch", () => {
  test("list route returns normalized shape and caches repeated requests", async () => {
    const { calls, fetchImpl } = captureFetch((url) => {
      expect(url.pathname).toBe("/3/movie/popular");
      return tmdbList(
        [
          {
            id: 101,
            title: "Popular Movie",
            poster_path: "/poster.jpg",
            backdrop_path: "/backdrop.jpg",
            release_date: "2024-06-01",
            vote_average: 7.8,
            overview: "An overview",
          },
        ],
        { page: 2, total_pages: 4, total_results: 80 },
      );
    });
    const cache = new TtlCache<unknown>();
    const env = emptyEnv({ TMDB_API_KEY: "route-list-key-1234" });
    const res = await callRoute("/api/tmdb/movies/popular?page=2", {
      env,
      fetchImpl,
      cache,
    });
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body).toEqual({
      page: 2,
      totalPages: 4,
      totalResults: 80,
      results: [
        {
          id: 101,
          title: "Popular Movie",
          posterPath: "/poster.jpg",
          backdropPath: "/backdrop.jpg",
          year: 2024,
          rating: 7.8,
          overview: "An overview",
        },
      ],
    });
    expect(calls.length).toBe(1);
    expect(calls[0]!.url.pathname).toBe("/3/movie/popular");
    expect(calls[0]!.url.searchParams.get("page")).toBe("2");
    expect(calls[0]!.url.searchParams.get("api_key")).toBe("route-list-key-1234");

    const again = await callRoute("/api/tmdb/movies/popular?page=2", {
      env,
      fetchImpl,
      cache,
    });
    expect(again.status).toBe(200);
    expect(calls.length).toBe(1);
  });

  test("TV filter and discover routes forward only allowlisted params", async () => {
    const { calls, fetchImpl } = captureFetch(() => tmdbList([]));
    const env = emptyEnv({ TMDB_API_KEY: "eyJtv-route-token" });

    const filterRes = await callRoute("/api/tmdb/tv/on-the-air", {
      env,
      fetchImpl,
    });
    expect(filterRes.status).toBe(200);
    expect(calls[0]!.url.pathname).toBe("/3/tv/on_the_air");
    expect(calls[0]!.url.searchParams.has("api_key")).toBe(false);
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer eyJtv-route-token");

    const discoverRes = await callRoute(
      "/api/tmdb/tv/discover?with_genres=18,35&first_air_date_year=2020&vote_average.gte=7.5&sort_by=popularity.desc&page=1",
      { env, fetchImpl },
    );
    expect(discoverRes.status).toBe(200);
    const discoverUrl = calls[1]!.url;
    expect(discoverUrl.pathname).toBe("/3/discover/tv");
    expect(Object.fromEntries(discoverUrl.searchParams.entries())).toEqual({
      with_genres: "18,35",
      first_air_date_year: "2020",
      "vote_average.gte": "7.5",
      sort_by: "popularity.desc",
      page: "1",
    });

    const movieDiscover = await callRoute(
      "/api/tmdb/movies/discover?with_genres=28&primary_release_year=2024&vote_average.gte=6&sort_by=vote_average.desc",
      { env, fetchImpl },
    );
    expect(movieDiscover.status).toBe(200);
    const movieUrl = calls[2]!.url;
    expect(movieUrl.pathname).toBe("/3/discover/movie");
    expect(Object.fromEntries(movieUrl.searchParams.entries())).toEqual({
      with_genres: "28",
      primary_release_year: "2024",
      "vote_average.gte": "6",
      sort_by: "vote_average.desc",
      page: "1",
    });
  });

  test("invalid filters, params and types are rejected without fetching", async () => {
    const { calls, fetchImpl } = captureFetch(() => tmdbList([]));
    const env = emptyEnv({ TMDB_API_KEY: "reject-key-1234" });
    for (const pathname of [
      "/api/tmdb/movies/nope",
      "/api/tmdb/tv/nope",
      "/api/tmdb/movies/popular?foo=bar",
      "/api/tmdb/movies/popular?with_genres=28",
      "/api/tmdb/movies/discover?first_air_date_year=2024",
      "/api/tmdb/tv/discover?primary_release_year=2024",
      "/api/tmdb/movies/discover?with_genres=28%20OR%201=1",
      "/api/tmdb/tv/discover?sort_by=bogus",
      "/api/tmdb/genres/person",
      "/api/tmdb/search?type=collection&query=x",
      "/api/tmdb/search?type=movie&query=",
      "/api/tmdb/search?type=movie&query=x&extra=1",
      "/api/tmdb/movie/not-a-number",
      "/api/tmdb/tv/0",
      "/api/tmdb/movie/550?append_to_response=credits",
    ]) {
      const res = await callRoute(pathname, { env, fetchImpl });
      expect(res.status).toBe(400);
      const body = await readJsonBody(res);
      expect(body.error.code).toBe("validation_error");
    }
    expect(calls.length).toBe(0);
  });

  test("search route returns normalized list", async () => {
    const { calls, fetchImpl } = captureFetch((url) => {
      expect(url.pathname).toBe("/3/search/movie");
      expect(url.searchParams.get("query")).toBe("matrix");
      expect(url.searchParams.get("page")).toBe("1");
      return tmdbList(
        [
          {
            id: 603,
            title: "The Matrix",
            poster_path: "/matrix.jpg",
            backdrop_path: "/matrix-bg.jpg",
            release_date: "1999-03-30",
            vote_average: 8.2,
            overview: "Neo",
          },
        ],
        { total_pages: 2, total_results: 20 },
      );
    });
    const res = await callRoute("/api/tmdb/search?type=movie&query=matrix&page=1", {
      env: emptyEnv({ TMDB_API_KEY: "search-key-1234" }),
      fetchImpl,
    });
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body.page).toBe(1);
    expect(body.totalPages).toBe(2);
    expect(body.results[0].title).toBe("The Matrix");
    expect(body.results[0].year).toBe(1999);
    expect(calls.length).toBe(1);
  });

  test("movie detail route normalizes details, appends credits/videos/external_ids and caches", async () => {
    const rawMovie = {
      id: 550,
      title: "Fight Club",
      overview: "Insomnia.",
      poster_path: "/fc.jpg",
      backdrop_path: "/fc-bg.jpg",
      release_date: "1999-10-15",
      vote_average: 8.438,
      runtime: 139,
      genres: [{ id: 18, name: "Drama" }],
      credits: {
        cast: [
          { id: 1, name: "Brad Pitt", character: "Tyler", profile_path: "/bp.jpg", order: 0 },
        ],
      },
      external_ids: { imdb_id: "tt0137523", tvdb_id: null },
      videos: {
        results: [
          { key: "abc", site: "YouTube", type: "Trailer", name: "Trailer" },
        ],
      },
    };
    const { calls, fetchImpl } = captureFetch(() => jsonResponse(rawMovie));
    const cache = new TtlCache<unknown>();
    const env = emptyEnv({ TMDB_API_KEY: "detail-key-1234" });
    const res = await callRoute("/api/tmdb/movie/550", { env, fetchImpl, cache });
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body).toMatchObject({
      id: 550,
      mediaType: "movie",
      title: "Fight Club",
      overview: "Insomnia.",
      posterPath: "/fc.jpg",
      backdropPath: "/fc-bg.jpg",
      year: 1999,
      rating: 8.438,
      runtime: 139,
      genres: [{ id: 18, name: "Drama" }],
      cast: [
        {
          id: 1,
          name: "Brad Pitt",
          character: "Tyler",
          profilePath: "/bp.jpg",
          order: 0,
        },
      ],
      externalIds: { imdbId: "tt0137523", tvdbId: null },
      seasons: [],
      videos: [{ key: "abc", site: "YouTube", type: "Trailer", name: "Trailer" }],
    });
    expect(calls.length).toBe(1);
    expect(calls[0]!.url.pathname).toBe("/3/movie/550");
    expect(calls[0]!.url.searchParams.get("append_to_response")).toBe(
      "credits,external_ids,videos",
    );
    expect(calls[0]!.url.searchParams.get("api_key")).toBe("detail-key-1234");

    const again = await callRoute("/api/tmdb/movie/550", { env, fetchImpl, cache });
    expect(again.status).toBe(200);
    expect(calls.length).toBe(1);
  });

  test("TV numeric id is detail while TV filter key is a list", async () => {
    const { calls, fetchImpl } = captureFetch((url) => {
      if (url.pathname === "/3/tv/1399") {
        return jsonResponse({
          id: 1399,
          name: "Game of Thrones",
          overview: "Winter.",
          poster_path: "/got.jpg",
          backdrop_path: "/got-bg.jpg",
          first_air_date: "2011-04-17",
          vote_average: 8.4,
          episode_run_time: [60],
          genres: [{ id: 18, name: "Drama" }],
          credits: { cast: [] },
          external_ids: { imdb_id: "tt0944947", tvdb_id: 121361 },
          videos: { results: [] },
          seasons: [
            {
              season_number: 1,
              name: "Season 1",
              episode_count: 10,
              air_date: "2011-04-17",
              poster_path: "/s1.jpg",
            },
          ],
        });
      }
      expect(url.pathname).toBe("/3/trending/tv/day");
      return tmdbList([]);
    });
    const env = emptyEnv({ TMDB_API_KEY: "tv-route-key-1234" });

    const detailRes = await callRoute("/api/tmdb/tv/1399", { env, fetchImpl });
    expect(detailRes.status).toBe(200);
    const detail = await readJsonBody(detailRes);
    expect(detail).toMatchObject({
      id: 1399,
      mediaType: "tv",
      title: "Game of Thrones",
      year: 2011,
      runtime: 60,
      externalIds: { imdbId: "tt0944947", tvdbId: 121361 },
      seasons: [
        {
          seasonNumber: 1,
          name: "Season 1",
          episodeCount: 10,
          airDate: "2011-04-17",
          posterPath: "/s1.jpg",
        },
      ],
    });

    const listRes = await callRoute("/api/tmdb/tv/trending-day", { env, fetchImpl });
    expect(listRes.status).toBe(200);
    expect(calls.length).toBe(2);
  });

  test("genres route returns normalized genres and caches for longer TTL", async () => {
    const { calls, fetchImpl } = captureFetch((url) => {
      expect(url.pathname).toBe("/3/genre/movie/list");
      return jsonResponse({
        genres: [
          { id: 28, name: "Action" },
          { id: 12, name: "Adventure" },
          { id: "bad", name: 7 },
        ],
      });
    });
    const cache = new TtlCache<unknown>();
    const env = emptyEnv({ TMDB_API_KEY: "genre-key-1234" });
    const res = await callRoute("/api/tmdb/genres/movie", { env, fetchImpl, cache });
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body.genres).toEqual([
      { id: 28, name: "Action" },
      { id: 12, name: "Adventure" },
    ]);
    const again = await callRoute("/api/tmdb/genres/movie", {
      env,
      fetchImpl,
      cache,
    });
    expect(again.status).toBe(200);
    expect(calls.length).toBe(1);
  });

  test("missing credentials returns actionable 503 and never fetches", async () => {
    const { calls, fetchImpl } = captureFetch(() => tmdbList([]));
    const res = await callRoute("/api/tmdb/movies/popular", {
      env: emptyEnv(),
      fetchImpl,
    });
    expect(res.status).toBe(503);
    const body = await readJsonBody(res);
    expect(body.error.code).toBe("tmdb_not_configured");
    expect(body.error.message).toMatch(/TMDB/i);
    expect(body.error.message).toMatch(/Settings/i);
    expect(calls.length).toBe(0);
  });

  test("upstream 401 maps to tmdb_auth_failed without leaking credentials", async () => {
    const env = emptyEnv({ TMDB_API_KEY: "sentinel-secret-key-9999" });
    const { fetchImpl } = captureFetch(() => jsonResponse({}, 401));
    const res = await callRoute("/api/tmdb/movies/popular", { env, fetchImpl });
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain("sentinel-secret-key-9999");
    const body = JSON.parse(text);
    expect(body.error.code).toBe("tmdb_auth_failed");
    expect(body.error.message).toMatch(/credential/i);
  });

  test("upstream 404 maps to tmdb_not_found", async () => {
    const env = emptyEnv({ TMDB_API_KEY: "notfound-key-1234" });
    const { fetchImpl } = captureFetch(() => jsonResponse({}, 404));
    const res = await callRoute("/api/tmdb/movie/999999", { env, fetchImpl });
    expect(res.status).toBe(404);
    const body = await readJsonBody(res);
    expect(body.error.code).toBe("tmdb_not_found");
  });

  test("timeout maps to tmdb_unreachable with a timed-out message", async () => {
    const env = emptyEnv({ TMDB_API_KEY: "timeout-key-1234" });
    const { fetchImpl } = captureFetch(() => {
      const err = new Error("The operation timed out");
      err.name = "TimeoutError";
      throw err;
    });
    const res = await callRoute("/api/tmdb/movies/popular", { env, fetchImpl });
    expect(res.status).toBe(502);
    const body = await readJsonBody(res);
    expect(body.error.code).toBe("tmdb_unreachable");
    expect(body.error.message.toLowerCase()).toContain("timed out");
  });

  test("network failure, upstream 500 and invalid JSON map to typed errors", async () => {
    const env = emptyEnv({ TMDB_API_KEY: "error-key-1234" });

    const network = await callRoute("/api/tmdb/movies/popular", {
      env,
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(network.status).toBe(502);
    expect((await readJsonBody(network)).error.code).toBe("tmdb_unreachable");

    const upstream = await callRoute("/api/tmdb/movies/popular", {
      env,
      fetchImpl: async () => new Response("boom", { status: 500 }),
    });
    expect(upstream.status).toBe(502);
    expect((await readJsonBody(upstream)).error.code).toBe("tmdb_error");

    const badJson = await callRoute("/api/tmdb/movies/popular", {
      env,
      fetchImpl: async () =>
        new Response("not json", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    expect(badJson.status).toBe(502);
    expect((await readJsonBody(badJson)).error.code).toBe("tmdb_error");
  });

  test("method not allowed and unknown TMDB routes return JSON errors", async () => {
    const env = emptyEnv({ TMDB_API_KEY: "misc-key-1234" });
    const { fetchImpl } = captureFetch(() => tmdbList([]));

    const post = await handleRequest(
      new Request("http://localhost/api/tmdb/movies/popular", { method: "POST" }),
      { publicDir, env, fetchImpl, tmdbCache: new TtlCache<unknown>() },
    );
    expect(post.status).toBe(405);
    expect((await readJsonBody(post)).error.code).toBe("method_not_allowed");

    for (const pathname of ["/api/tmdb", "/api/tmdb/nope", "/api/tmdb/movies"]) {
      const res = await callRoute(pathname, { env, fetchImpl });
      expect(res.status).toBe(404);
      expect((await readJsonBody(res)).error.code).toBe("not_found");
    }
  });
});
