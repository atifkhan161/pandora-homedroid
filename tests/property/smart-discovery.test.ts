import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  normalizeWatchProviders,
  normalizeCollection,
  normalizeDetails,
  listPath,
} from "../../server/lib/tmdb.ts";
import { handleTmdb } from "../../server/routes/tmdb.ts";
import { TtlCache } from "../../server/lib/cache.ts";
import type { FetchLike } from "../../server/lib/http.ts";
import {
  normalizeWatchRegion,
  sanitizePowerDiscoverFilters,
  pickSurpriseItem,
  buildReleaseCalendar,
  // @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/smart-discovery.js";

const ENV = { TMDB_API_KEY: "stub-tmdb-key" };

describe("CP52 — watch providers normalization & route (R9.1–R9.4)", () => {
  test("CP52/R9.1: extracts deduplicated flatrate/rent/buy for valid 2-letter uppercase region", () => {
    const out = normalizeWatchProviders(
      {
        results: {
          US: {
            link: "https://www.themoviedb.org/movie/550/watch?locale=US",
            flatrate: [
              { provider_id: 8, provider_name: "Netflix", logo_path: "/nf.jpg" },
              { provider_id: 8, provider_name: "Netflix Dup", logo_path: "/nf.jpg" },
            ],
            rent: [{ provider_id: 2, provider_name: "Apple TV", logo_path: "/atv.jpg" }],
            buy: [{ provider_id: 10, provider_name: "Amazon Video", logo_path: "/az.jpg" }],
          },
        },
      },
      "us",
    );
    expect(out.region).toBe("US");
    expect(out.flatrate.length).toBe(1);
    expect(out.rent[0]?.name).toBe("Apple TV");
    expect(out.buy[0]?.name).toBe("Amazon Video");
    expect(normalizeWatchRegion("in")).toBe("IN");
    expect(normalizeWatchRegion("bad!")).toBe("US");
  });

  test("CP52/R9.1: watch-providers route caches and rejects invalid region/ids with 400", async () => {
    let fetches = 0;
    const fetchImpl: FetchLike = async () => {
      fetches += 1;
      return Response.json({
        results: {
          IN: {
            link: "https://www.themoviedb.org/movie/550/watch?locale=IN",
            flatrate: [{ provider_id: 8, provider_name: "Netflix", logo_path: "/nf.jpg" }],
          },
        },
      });
    };
    const cache = new TtlCache<unknown>();
    const r1 = await handleTmdb(
      new Request("http://localhost/api/tmdb/movie/550/watch-providers?region=IN"),
      { env: ENV, fetchImpl, cache },
    );
    expect(r1.status).toBe(200);
    const r2 = await handleTmdb(
      new Request("http://localhost/api/tmdb/movie/550/watch-providers?region=IN"),
      { env: ENV, fetchImpl, cache },
    );
    expect(r2.status).toBe(200);
    expect(fetches).toBe(1);

    const bad = await handleTmdb(
      new Request("http://localhost/api/tmdb/movie/550/watch-providers?region=123"),
      { env: ENV, fetchImpl, cache },
    );
    expect(bad.status).toBe(400);
  });
});

describe("CP53 — movie collections & details metadata (R10.1, R10.2, R10.4)", () => {
  test("CP53/R10.2: normalizeCollection sorts parts ascending by release date with undated last", () => {
    const col = normalizeCollection({
      id: 10,
      name: "Dune Collection",
      overview: "Arrakis saga",
      parts: [
        { id: 3, title: "Part 3", release_date: null },
        { id: 2, title: "Part 2", release_date: "2024-03-01" },
        { id: 1, title: "Part 1", release_date: "2021-10-22" },
      ],
    });
    expect(col.parts.map((p) => p.id)).toEqual([1, 2, 3]);
  });

  test("CP53/R10.1: normalizeDetails exposes movie collection and TV nextEpisodeToAir", () => {
    const movie = normalizeDetails(
      {
        id: 438631,
        title: "Dune",
        belongs_to_collection: { id: 726871, name: "Dune Collection", poster_path: "/d.jpg", backdrop_path: "/db.jpg" },
      },
      "movie",
    );
    expect(movie.collection?.id).toBe(726871);

    const tv = normalizeDetails(
      {
        id: 1396,
        name: "Breaking Bad",
        next_episode_to_air: { season_number: 2, episode_number: 4, name: "Down", air_date: "2027-01-10" },
      },
      "tv",
    );
    expect(tv.nextEpisodeToAir).toEqual({
      seasonNumber: 2,
      episodeNumber: 4,
      name: "Down",
      airDate: "2027-01-10",
    });
  });
});

describe("CP54 — Power Discover allowlist & disjoint genre sets (R11.1, R11.2, R11.4)", () => {
  test("CP54/R11.2: sanitizePowerDiscoverFilters keeps with_genres and without_genres disjoint", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 30 }), { maxLength: 8 }),
        fc.array(fc.integer({ min: 1, max: 30 }), { maxLength: 8 }),
        (withG, withoutG) => {
          const out = sanitizePowerDiscoverFilters({
            genres: withG,
            excludeGenres: withoutG,
            maxRuntime: "120",
            language: "en",
            watchProvider: "8",
            watchRegion: "us",
          });
          const withSet = new Set(out.with_genres ? out.with_genres.split(",") : []);
          const withoutList = out.without_genres ? out.without_genres.split(",") : [];
          for (const id of withoutList) {
            expect(withSet.has(id)).toBe(false);
          }
          expect(out["with_runtime.lte"]).toBe("120");
          expect(out.with_original_language).toBe("en");
          expect(out.with_watch_providers).toBe("8");
          expect(out.watch_region).toBe("US");
        },
      ),
    );
  });

  test("CP54/R11.1-R11.4: listPath accepts valid Power Discover params and rejects invalid values", () => {
    const req = listPath("movie", "discover", {
      "with_runtime.lte": "90",
      with_original_language: "ja",
      without_genres: "27,53",
      with_watch_providers: "8",
      watch_region: "US",
    });
    expect(req.params["with_runtime.lte"]).toBe("90");
    expect(req.params.with_original_language).toBe("ja");
    expect(req.params.without_genres).toBe("27,53");
    expect(req.params.with_watch_providers).toBe("8");
    expect(req.params.watch_region).toBe("US");

    expect(() => listPath("movie", "discover", { "with_runtime.lte": "5" })).toThrow();
    expect(() => listPath("movie", "discover", { with_original_language: "ENGLISH" })).toThrow();
    expect(() => listPath("movie", "discover", { watch_region: "USA" })).toThrow();
  });
});

describe("CP55 — Surprise Me random picker (R12.1–R12.3)", () => {
  test("CP55/R12.1-R12.3: returns null on empty, stays in pool, and avoids repeating lastKey when length >= 2", () => {
    expect(pickSurpriseItem([])).toBeNull();
    const pool = [
      { id: 1, mediaType: "movie", title: "One" },
      { id: 2, mediaType: "movie", title: "Two" },
      { id: 3, mediaType: "tv", title: "Three" },
    ];
    fc.assert(
      fc.property(
        fc.constantFrom("movie:1", "movie:2", "tv:3"),
        fc.double({ min: 0, max: 0.99999, noNaN: true }),
        (lastKey, r) => {
          const picked = pickSurpriseItem(pool, { lastKey, random: () => r });
          expect(picked).not.toBeNull();
          expect(pool.includes(picked)).toBe(true);
          expect(`${picked.mediaType}:${picked.id}`).not.toBe(lastKey);
        },
      ),
    );
  });
});

describe("CP56 — Watchlist Release Calendar (R13.1–R13.4)", () => {
  test("CP56/R13.1-R13.2: keeps only dates >= todayIso sorted ascending chronologically", () => {
    const groups = buildReleaseCalendar(
      [
        { mediaType: "movie", id: 1, title: "Past", releaseDate: "2026-12-01" },
        { mediaType: "movie", id: 2, title: "Later", releaseDate: "2027-02-15" },
        {
          mediaType: "tv",
          id: 3,
          title: "Next Ep",
          nextEpisodeToAir: { seasonNumber: 2, episodeNumber: 3, name: "Drop", airDate: "2027-01-05" },
        },
        null,
      ],
      { todayIso: "2026-12-30" },
    );
    expect(groups.map((g: { date: string }) => g.date)).toEqual(["2027-01-05", "2027-02-15"]);
    expect(groups[0].entries[0].subtitle).toBe("S02E03 · Drop");
    expect(groups[1].entries[0].title).toBe("Later");
  });
});
