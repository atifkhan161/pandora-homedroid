import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { TtlCache } from "../../server/lib/cache.ts";
import { ValidationError } from "../../server/lib/errors.ts";
import type { FetchLike } from "../../server/lib/http.ts";
import * as tmdbLib from "../../server/lib/tmdb.ts";
import { handleTmdb } from "../../server/routes/tmdb.ts";
import {
  parseSearchParams,
  serializeSearchParams,
  // @ts-expect-error - plain JS frontend module
} from "../../public/js/ux.js";
import {
  MAX_RECENT_SEARCHES,
  addRecentSearch,
  parseRecentSearches,
  serializeRecentSearches,
  // @ts-expect-error - plain JS frontend module
} from "../../public/js/pages/search.js";
import {
  ICON_NAMES,
  // @ts-expect-error - plain JS frontend module
} from "../../public/js/icons.js";

async function loadCastModule(): Promise<Record<string, any> | null> {
  try {
    // @ts-expect-error - plain JS frontend module (no type declarations)
    return (await import("../../public/js/cast.js")) as Record<string, any>;
  } catch {
    return null;
  }
}

let envCounter = 0;
function stubEnv(extra: Record<string, string> = {}): Record<string, string> {
  envCounter += 1;
  return {
    PANDORA_DATA_DIR: `/tmp/pandora-cast-test-${process.pid}-${envCounter}-missing`,
    TMDB_API_KEY: "stub-tmdb-key",
    ...extra,
  };
}

function getReq(pathAndQuery: string): Request {
  return new Request(`http://localhost${pathAndQuery}`);
}

describe("CP58 — SearchType allowlist & searchPath validation (R1.1, R1.2, R1.3)", () => {
  test("CP58/R1.1: searchPath builds /3/search/person with include_adult=false and caps page at 500", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 60 }).filter((s) => s.trim().length > 0),
        fc.integer({ min: 1, max: 1200 }),
        (query, page) => {
          const req = (tmdbLib.searchPath as (t: string, q: string, p: number) => tmdbLib.UpstreamRequest)(
            "person",
            query,
            page,
          );
          expect(req.path).toBe("/3/search/person");
          expect(req.params.query).toBe(query.trim());
          expect(req.params.page).toBe(String(Math.min(page, 500)));
          expect(req.params.include_adult).toBe("false");
        },
      ),
      { numRuns: 50 },
    );
  });

  test("CP58/R1.2: searchPath keeps movie/tv paths unchanged and rejects invalid types/queries", () => {
    const movieReq = tmdbLib.searchPath("movie", "Inception", 2);
    expect(movieReq.path).toBe("/3/search/movie");
    expect(movieReq.params).toEqual({ query: "Inception", page: "2" });

    const tvReq = tmdbLib.searchPath("tv", "Severance", 1);
    expect(tvReq.path).toBe("/3/search/tv");
    expect(tvReq.params).toEqual({ query: "Severance", page: "1" });

    expect(() =>
      (tmdbLib.searchPath as (t: string, q: string) => unknown)("company", "A24"),
    ).toThrow(ValidationError);
    expect(() =>
      (tmdbLib.searchPath as (t: string, q: string) => unknown)("person", "   "),
    ).toThrow(ValidationError);
    expect(() =>
      (tmdbLib.searchPath as (t: string, q: string) => unknown)("person", "a".repeat(201)),
    ).toThrow(ValidationError);
  });

  test("CP58/R1.3: isMediaType stays strictly movie|tv while isSearchType includes person", () => {
    expect(tmdbLib.isMediaType("movie")).toBe(true);
    expect(tmdbLib.isMediaType("tv")).toBe(true);
    expect(tmdbLib.isMediaType("person")).toBe(false);

    const isSearchType = (tmdbLib as Record<string, unknown>).isSearchType;
    expect(typeof isSearchType).toBe("function");
    if (typeof isSearchType === "function") {
      expect(isSearchType("movie")).toBe(true);
      expect(isSearchType("tv")).toBe(true);
      expect(isSearchType("person")).toBe(true);
      expect(isSearchType("collection")).toBe(false);
    }
  });
});

describe("CP59 — normalizePersonSearchResponse invariants (R1.4)", () => {
  test("CP59/R1.4: drops invalid ids, normalizes knownFor entries, clamps pagination", () => {
    const normalize = (tmdbLib as Record<string, unknown>).normalizePersonSearchResponse;
    expect(typeof normalize).toBe("function");
    if (typeof normalize !== "function") return;

    const raw = {
      page: 999,
      total_pages: 750,
      total_results: -5,
      results: [
        {
          id: 525,
          name: "Christopher Nolan",
          profile_path: "/nolan.jpg",
          known_for_department: "Directing",
          popularity: 42.5,
          known_for: [
            {
              id: 27205,
              media_type: "movie",
              title: "Inception",
              release_date: "2010-07-15",
              poster_path: "/inc.jpg",
              vote_average: 8.4,
            },
            {
              id: 100,
              media_type: "tv",
              name: "Example Show",
              first_air_date: "2022-03-01",
              poster_path: null,
              vote_average: 7.5,
            },
            { id: 999, media_type: "person", name: "Ignore me" },
            { id: -1, media_type: "movie", title: "Bad id" },
          ],
        },
        { id: 0, name: "Zero id" },
        { id: -3, name: "Negative id" },
        null,
        "garbage",
      ],
    };

    const out = normalize(raw) as tmdbLib.TmdbListResponse & { results: any[] };
    expect(out.page).toBe(500);
    expect(out.totalPages).toBe(500);
    expect(out.totalResults).toBe(0);
    expect(out.results).toHaveLength(1);
    expect(out.results[0]).toEqual({
      id: 525,
      name: "Christopher Nolan",
      profilePath: "/nolan.jpg",
      knownForDepartment: "Directing",
      popularity: 42.5,
      knownFor: [
        {
          id: 27205,
          mediaType: "movie",
          title: "Inception",
          year: 2010,
          posterPath: "/inc.jpg",
          rating: 8.4,
        },
        {
          id: 100,
          mediaType: "tv",
          title: "Example Show",
          year: 2022,
          posterPath: null,
          rating: 7.5,
        },
      ],
    });
  });

  test("CP59/R1.4: handles malformed payloads without throwing", () => {
    const normalize = (tmdbLib as Record<string, unknown>).normalizePersonSearchResponse;
    expect(typeof normalize).toBe("function");
    if (typeof normalize !== "function") return;

    fc.assert(
      fc.property(fc.anything(), (payload) => {
        const res = normalize(payload) as {
          page: number;
          totalPages: number;
          totalResults: number;
          results: Array<{ id: number; name: string; knownFor: unknown[] }>;
        };
        expect(res.page).toBeGreaterThanOrEqual(1);
        expect(res.page).toBeLessThanOrEqual(500);
        expect(res.totalPages).toBeGreaterThanOrEqual(0);
        expect(res.totalPages).toBeLessThanOrEqual(500);
        expect(Array.isArray(res.results)).toBe(true);
        for (const item of res.results) {
          expect(Number.isInteger(item.id) && item.id > 0).toBe(true);
          expect(typeof item.name).toBe("string");
          expect(Array.isArray(item.knownFor)).toBe(true);
        }
      }),
      { numRuns: 50 },
    );
  });
});

describe("CP60 — GET /api/tmdb/search?type=person route contract & cache (R1.1, R1.2, R1.5, R1.6)", () => {
  test("CP60/R1.1+R1.5: proxies /3/search/person with include_adult=false and reuses 5-min TTL cache", async () => {
    const urls: URL[] = [];
    const fetchImpl: FetchLike = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      urls.push(url);
      return Response.json({
        page: 1,
        total_pages: 3,
        total_results: 42,
        results: [
          {
            id: 287,
            name: "Brad Pitt",
            profile_path: "/bp.jpg",
            known_for_department: "Acting",
            popularity: 50,
            known_for: [
              { id: 550, media_type: "movie", title: "Fight Club", release_date: "1999-10-15", poster_path: "/fc.jpg", vote_average: 8.4 },
            ],
          },
        ],
      });
    };

    const cache = new TtlCache<unknown>();
    const env = stubEnv();
    const res1 = await handleTmdb(
      getReq("/api/tmdb/search?type=person&query=Brad%20Pitt&page=1"),
      { env, fetchImpl, cache },
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as any;
    expect(body1.results[0].name).toBe("Brad Pitt");
    expect(body1.results[0].knownFor[0].title).toBe("Fight Club");
    expect(urls).toHaveLength(1);
    expect(urls[0]?.pathname).toBe("/3/search/person");
    expect(urls[0]?.searchParams.get("include_adult")).toBe("false");
    expect(urls[0]?.searchParams.get("query")).toBe("Brad Pitt");

    // Second identical request hits cache.
    const res2 = await handleTmdb(
      getReq("/api/tmdb/search?type=person&query=Brad%20Pitt&page=1"),
      { env, fetchImpl, cache },
    );
    expect(res2.status).toBe(200);
    expect(urls).toHaveLength(1);
  });

  test("CP60/R1.2+R1.3: rejects extra params, duplicate params, empty query, and person on media-only routes", async () => {
    const fetchImpl: FetchLike = async () => new Response("should not call", { status: 500 });
    const env = stubEnv();

    for (const bad of [
      "/api/tmdb/search?type=person&query=Nolan&extra=1",
      "/api/tmdb/search?type=person&query=Nolan&query=Villeneuve",
      "/api/tmdb/search?type=person&query=%20%20",
      "/api/tmdb/genres/person",
      "/api/tmdb/movies/person",
    ]) {
      const res = await handleTmdb(getReq(bad), { env, fetchImpl });
      expect(res.status).toBe(400);
    }
  });

  test("CP60/R1.6: maps TMDB 401 without retrying and without leaking credentials", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return new Response(JSON.stringify({ status_code: 7, status_message: "Invalid API key" }), { status: 401 });
    };
    const res = await handleTmdb(
      getReq("/api/tmdb/search?type=person&query=Nolan&page=1"),
      { env: stubEnv({ TMDB_API_KEY: "super-secret-xyz" }), fetchImpl, cache: new TtlCache(), retry: { retryBaseDelayMs: 0, sleep: async () => {} } },
    );
    expect(res.status).toBe(401);
    expect(calls).toBe(1);
    const text = await res.text();
    expect(text).not.toContain("super-secret-xyz");
  });
});

describe("CP61 — normalizePerson extended cast + crew credits (R4.1–R4.5)", () => {
  test("CP61/R4.1–R4.4: includes all cast & crew credits, merges crew jobs sorted, preserves existing fields + adds new metadata", () => {
    const raw = {
      id: 525,
      name: "Christopher Nolan",
      biography: "Director and writer.",
      known_for_department: "Directing",
      birthday: "1970-07-30",
      deathday: null,
      place_of_birth: "London, England",
      profile_path: "/nolan.jpg",
      popularity: 64.2,
      combined_credits: {
        cast: [
          {
            id: 10,
            media_type: "movie",
            title: "Alpha",
            poster_path: "/a.jpg",
            release_date: "2020-05-01",
            vote_average: 7.5,
            popularity: 20,
            character: "Cameo",
          },
          {
            id: 10,
            media_type: "movie",
            title: "Alpha",
            release_date: "2020-05-01",
            vote_average: 7.5,
            popularity: 20,
            character: "Duplicate",
          },
          {
            id: 20,
            media_type: "tv",
            name: "Beta Show",
            first_air_date: "2022-01-10",
            vote_average: 8.1,
            popularity: 20,
            character: "Host",
            episode_count: 12,
          },
          { id: 30, media_type: "unknown", title: "Skip" },
          { id: 0, media_type: "movie", title: "Bad id" },
        ],
        crew: [
          {
            id: 27205,
            media_type: "movie",
            title: "Inception",
            poster_path: "/inc.jpg",
            release_date: "2010-07-15",
            vote_average: 8.4,
            popularity: 95,
            job: "Writer",
            department: "Writing",
          },
          {
            id: 27205,
            media_type: "movie",
            title: "Inception",
            poster_path: "/inc.jpg",
            release_date: "2010-07-15",
            vote_average: 8.4,
            popularity: 95,
            job: "Director",
            department: "Directing",
          },
          {
            id: 27205,
            media_type: "movie",
            title: "Inception",
            poster_path: "/inc.jpg",
            release_date: "2010-07-15",
            vote_average: 8.4,
            popularity: 95,
            job: "Director",
            department: "Directing",
          },
          {
            id: 500,
            media_type: "tv",
            name: "Mini Series",
            first_air_date: "2021-09-01",
            vote_average: 7.9,
            popularity: 40,
            job: "Executive Producer",
            department: "Production",
            episode_count: 6,
          },
        ],
      },
    };

    const person = tmdbLib.normalizePerson(raw) as any;
    expect(person.deathday).toBeNull();
    expect(person.popularity).toBe(64.2);

    // Cast deduplicated, sorted by popularity desc then year desc then title asc.
    expect(person.credits).toHaveLength(2);
    expect(person.credits[0].id).toBe(20);
    expect(person.credits[0].episodeCount).toBe(12);
    expect(person.credits[0].releaseDate).toBe("2022-01-10");
    expect(person.credits[1].id).toBe(10);
    expect(person.credits[1].episodeCount).toBeNull();
    expect(person.credits[1].releaseDate).toBe("2020-05-01");

    // Crew deduplicated, merged unique sorted jobs & departments.
    expect(Array.isArray(person.crewCredits)).toBe(true);
    expect(person.crewCredits).toHaveLength(2);
    expect(person.crewCredits[0].id).toBe(27205);
    expect(person.crewCredits[0].jobs).toEqual(["Director", "Writer"]);
    expect(person.crewCredits[0].departments).toEqual(["Directing", "Writing"]);
    expect(person.crewCredits[1].id).toBe(500);
    expect(person.crewCredits[1].episodeCount).toBe(6);
  });

  test("CP61/R4.2: does not cap large filmographies (e.g. > 50 cast credits)", () => {
    const manyCast = Array.from({ length: 65 }, (_, i) => ({
      id: i + 1,
      media_type: i % 2 === 0 ? "movie" : "tv",
      title: `Movie ${i + 1}`,
      name: `Show ${i + 1}`,
      release_date: `20${String(i % 25).padStart(2, "0")}-01-01`,
      first_air_date: `20${String(i % 25).padStart(2, "0")}-02-01`,
      popularity: 100 - i,
      vote_average: 7,
      character: `Role ${i + 1}`,
    }));
    const person = tmdbLib.normalizePerson({
      id: 1,
      name: "Prolific Actor",
      combined_credits: { cast: manyCast, crew: [] },
    }) as any;
    expect(person.credits).toHaveLength(65);
    expect(person.crewCredits).toEqual([]);
  });

  test("CP61/R4.5: handles malformed person payloads without throwing", () => {
    fc.assert(
      fc.property(fc.anything(), (payload) => {
        const person = tmdbLib.normalizePerson(payload) as any;
        expect(typeof person.name).toBe("string");
        expect(Array.isArray(person.credits)).toBe(true);
        expect(Array.isArray(person.crewCredits)).toBe(true);
        expect(typeof person.popularity).toBe("number");
      }),
      { numRuns: 50 },
    );
  });
});

describe("CP62 — search URL param round-trip & parseSearchType with person (R2.3)", () => {
  test("CP62/R2.3: parseSearchParams and serializeSearchParams round-trip movie, tv, and person", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.constantFrom("movie", "tv", "person"),
        (rawQ, type) => {
          const serialized = serializeSearchParams({ q: rawQ, type });
          const parsed = parseSearchParams(serialized);
          const trimmed = rawQ.trim();
          expect(parsed.q).toBe(trimmed);
          expect(parsed.type).toBe(trimmed ? type : "movie");
          if (!trimmed) expect(serialized).toBe("");
          else if (type === "person") expect(serialized).toContain("type=person");
        },
      ),
      { numRuns: 50 },
    );
    expect(parseSearchParams("?q=Nolan&type=person")).toEqual({ q: "Nolan", type: "person" });
    expect(parseSearchParams("?q=Nolan&type=bogus")).toEqual({ q: "Nolan", type: "movie" });
  });

  test("CP62/R2.2+R2.3: public/js/cast.js exports parseSearchType and searchPlaceholderFor", async () => {
    const cast = await loadCastModule();
    expect(cast).not.toBeNull();
    if (!cast) return;
    expect(cast.parseSearchType("person")).toBe("person");
    expect(cast.parseSearchType("tv")).toBe("tv");
    expect(cast.parseSearchType("movie")).toBe("movie");
    expect(cast.parseSearchType("unknown")).toBe("movie");
    expect(cast.searchPlaceholderFor("person")).toBe("Search cast & crew");
    expect(cast.searchPlaceholderFor("tv")).toBe("Search TV shows");
    expect(cast.searchPlaceholderFor("movie")).toBe("Search movies");
    expect(ICON_NAMES).toContain("user");
  });
});

describe("CP63 — recent searches support person entries (R2.4, R2.5)", () => {
  test("CP63/R2.4+R2.5: preserves person entries, dedupes per (type,query), caps at MAX_RECENT_SEARCHES", () => {
    let list: Array<{ query: string; type: string }> = [];
    list = addRecentSearch(list, { query: "Nolan", type: "person" });
    list = addRecentSearch(list, { query: "Nolan", type: "movie" });
    list = addRecentSearch(list, { query: "nolan", type: "person" });
    expect(list).toEqual([
      { query: "nolan", type: "person" },
      { query: "Nolan", type: "movie" },
    ]);

    const roundTripped = parseRecentSearches(serializeRecentSearches(list));
    expect(roundTripped).toEqual(list);

    // Invalid types dropped and malformed JSON never throws.
    expect(parseRecentSearches("{bad json")).toEqual([]);
    expect(
      parseRecentSearches([
        { query: "Valid", type: "person" },
        { query: "Invalid", type: "director" },
        { query: "   ", type: "person" },
      ]),
    ).toEqual([{ query: "Valid", type: "person" }]);

    let capped: Array<{ query: string; type: string }> = [];
    for (let i = 0; i < MAX_RECENT_SEARCHES + 4; i += 1) {
      capped = addRecentSearch(capped, { query: `Person ${i}`, type: "person" });
    }
    expect(capped).toHaveLength(MAX_RECENT_SEARCHES);
  });
});

describe("CP64 — person role filter, counts, and sorting invariants (R5.2, R5.3, R5.4)", () => {
  test("CP64/R5.2–R5.4: default role, merged all-role dedupe, counts sum, sort order & non-mutation", async () => {
    const cast = await loadCastModule();
    expect(cast).not.toBeNull();
    if (!cast) return;

    const actor = {
      knownForDepartment: "Acting",
      credits: [
        { mediaType: "movie", id: 1, title: "Alpha", year: 2022, rating: 7.5, popularity: 20, character: "Hero" },
        { mediaType: "tv", id: 2, title: "Show B", year: null, rating: 9.0, popularity: 50, character: "Lead", episodeCount: 10 },
      ],
      crewCredits: [
        { mediaType: "movie", id: 1, title: "Alpha", year: 2022, rating: 7.5, popularity: 20, jobs: ["Producer"], departments: ["Production"] },
        { mediaType: "movie", id: 3, title: "Gamma", year: 2018, rating: 8.2, popularity: 10, jobs: ["Director"], departments: ["Directing"] },
      ],
    };

    expect(cast.defaultPersonRoleFilter(actor)).toBe("cast");
    expect(cast.defaultPersonRoleFilter({ ...actor, knownForDepartment: "Directing" })).toBe("crew");
    expect(cast.defaultPersonRoleFilter({ knownForDepartment: "Acting", credits: [], crewCredits: actor.crewCredits })).toBe("crew");

    const allRole = cast.selectRoleCredits(actor, "all");
    expect(allRole).toHaveLength(3);
    const mergedAlpha = allRole.find((c: any) => c.mediaType === "movie" && c.id === 1);
    expect(mergedAlpha.character).toBe("Hero");
    expect(mergedAlpha.jobs).toEqual(["Producer"]);

    const counts = cast.countPersonCredits(allRole);
    expect(counts).toEqual({ all: 3, movie: 2, tv: 1 });
    expect(counts.all).toBe(counts.movie + counts.tv);

    const snapshot = JSON.stringify(allRole);
    const newest = cast.filterAndSortPersonCredits(allRole, { mediaFilter: "all", sortBy: "newest" });
    expect(newest.map((c: any) => c.id)).toEqual([1, 3, 2]);
    const oldest = cast.filterAndSortPersonCredits(allRole, { mediaFilter: "all", sortBy: "oldest" });
    expect(oldest.map((c: any) => c.id)).toEqual([3, 1, 2]);
    const byRating = cast.filterAndSortPersonCredits(allRole, { mediaFilter: "all", sortBy: "rating" });
    expect(byRating.map((c: any) => c.id)).toEqual([2, 3, 1]);
    const moviesOnly = cast.filterAndSortPersonCredits(allRole, { mediaFilter: "movie", sortBy: "popularity" });
    expect(moviesOnly.map((c: any) => c.id)).toEqual([1, 3]);
    expect(JSON.stringify(allRole)).toBe(snapshot);
  });
});

describe("CP65 — formatPersonKnownFor and formatCreditRole safety (R3.2, R5.5)", () => {
  test("CP65/R3.2+R5.5: formats concise summaries, character+episodes, and crew jobs safely", async () => {
    const cast = await loadCastModule();
    expect(cast).not.toBeNull();
    if (!cast) return;

    expect(
      cast.formatPersonKnownFor([
        { title: "Inception" },
        { title: "Interstellar" },
        { title: "Dunkirk" },
        { title: "Tenet" },
      ]),
    ).toBe("Inception, Interstellar, Dunkirk");
    expect(cast.formatPersonKnownFor(null)).toBe("");
    expect(cast.formatPersonKnownFor([{ title: "  " }, null])).toBe("");

    expect(
      cast.formatCreditRole({ mediaType: "tv", character: "Walter White", episodeCount: 62 }),
    ).toBe("Walter White · 62 eps");
    expect(
      cast.formatCreditRole({ mediaType: "tv", character: "Cameo", episodeCount: 1 }),
    ).toBe("Cameo · 1 ep");
    expect(
      cast.formatCreditRole({ mediaType: "movie", character: "Cobb", jobs: ["Producer"] }),
    ).toBe("Cobb · Producer");
    expect(
      cast.formatCreditRole({ mediaType: "movie", jobs: ["Director", "Writer"] }),
    ).toBe("Director, Writer");
    expect(cast.formatCreditRole(null)).toBe("");
  });
});
