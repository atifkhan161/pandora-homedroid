import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  normalizeEpisodes,
  normalizePerson,
} from "../../server/lib/tmdb.ts";
import { handleTmdb } from "../../server/routes/tmdb.ts";
import { TtlCache } from "../../server/lib/cache.ts";
import type { FetchLike } from "../../server/lib/http.ts";
import {
  pickBestTrailer,
  buildExternalLinks,
  buildEpisodeQuery,
  filterPersonCredits,
  // @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/discovery.js";

const ENV = { TMDB_API_KEY: "stub-tmdb-key" };

function makeTmdbStub() {
  let fetches = 0;
  const fetchImpl: FetchLike = async (input) => {
    fetches += 1;
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith("/recommendations")) {
      return Response.json({
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [{ id: 77, title: "Se7en", poster_path: "/7.jpg", vote_average: 8.3, release_date: "1995-09-22" }],
      });
    }
    if (/\/3\/tv\/\d+\/season\/\d+$/.test(url.pathname)) {
      return Response.json({
        episodes: [
          { episode_number: 2, name: "Cat's in the Bag...", overview: "Second ep", air_date: "2008-01-27", runtime: 48, still_path: "/e2.jpg" },
          { episode_number: 1, name: "Pilot", overview: "First ep", air_date: "2008-01-20", runtime: 58, still_path: "/e1.jpg" },
        ],
      });
    }
    if (/\/3\/person\/\d+$/.test(url.pathname)) {
      return Response.json({
        id: 287,
        name: "Brad Pitt",
        biography: "Actor and producer.",
        known_for_department: "Acting",
        birthday: "1963-12-18",
        place_of_birth: "Shawnee, Oklahoma",
        profile_path: "/bp.jpg",
        combined_credits: {
          cast: [
            { id: 550, media_type: "movie", title: "Fight Club", poster_path: "/fc.jpg", release_date: "1999-10-15", vote_average: 8.4, popularity: 90, character: "Tyler Durden" },
            { id: 99, media_type: "tv", name: "Stub Show", poster_path: null, first_air_date: "2020-01-01", vote_average: 7.2, popularity: 30, character: "Self" },
          ],
        },
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, getFetches: () => fetches };
}

describe("CP48 — trailer picker & external links (R6.1, R6.2)", () => {
  test("CP48/R6.1: prefers Official Trailer > Trailer > Teaser > other YouTube video and rejects unsafe keys", () => {
    const videos = [
      { key: "bad key!", site: "YouTube", type: "Trailer", name: "Official Trailer" },
      { key: "vimeo123456", site: "Vimeo", type: "Trailer", name: "Official Trailer" },
      { key: "aaaaaaaaaaa", site: "YouTube", type: "Clip", name: "Clip" },
      { key: "bbbbbbbbbbb", site: "YouTube", type: "Teaser", name: "Teaser" },
      { key: "ccccccccccc", site: "YouTube", type: "Trailer", name: "International Trailer" },
      { key: "ddddddddddd", site: "YouTube", type: "Trailer", name: "Official Trailer" },
    ];
    expect(pickBestTrailer(videos)?.key).toBe("ddddddddddd");
    expect(pickBestTrailer(videos.slice(0, 5))?.key).toBe("ccccccccccc");
    expect(pickBestTrailer(videos.slice(0, 4))?.key).toBe("bbbbbbbbbbb");
    expect(pickBestTrailer(videos.slice(0, 3))?.key).toBe("aaaaaaaaaaa");
    expect(pickBestTrailer(videos.slice(0, 2))).toBeNull();
  });

  test("CP48/R6.2: emits IMDb link only for valid ^tt\\d+$ ids", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (rawImdb) => {
        const links = buildExternalLinks({
          mediaType: "movie",
          id: 550,
          externalIds: { imdbId: rawImdb },
        });
        const imdb = links.find((l: { label: string }) => l.label === "IMDb");
        if (/^tt\d+$/.test(rawImdb.trim())) {
          expect(imdb?.href).toBe(`https://www.imdb.com/title/${rawImdb.trim()}/`);
        } else {
          expect(imdb).toBeUndefined();
        }
        expect(links.some((l: { label: string }) => l.label === "TMDB")).toBe(true);
      }),
    );
  });
});

describe("CP49 — TMDB recommendations, season episodes & person normalization/routes (R6.3, R7.1, R7.4, R8.1)", () => {
  test("CP49/R7.1: normalizeEpisodes sorts ascending and handles missing fields safely", () => {
    const out = normalizeEpisodes({
      episodes: [
        { episode_number: 3, name: "", air_date: "2008-02-10" },
        { episode_number: 1, name: "Pilot", runtime: 58 },
        { episode_number: 1, name: "Duplicate" },
        null,
      ],
    });
    expect(out.map((e) => e.episodeNumber)).toEqual([1, 3]);
    expect(out[0]?.name).toBe("Pilot");
    expect(out[1]?.name).toBe("Episode 3");
  });

  test("CP49/R7.4: normalizePerson sorts credits by popularity descending and deduplicates", () => {
    const person = normalizePerson({
      id: 10,
      name: "Test Actor",
      combined_credits: {
        cast: [
          { id: 1, media_type: "movie", title: "Low", popularity: 5 },
          { id: 2, media_type: "movie", title: "High", popularity: 99 },
          { id: 2, media_type: "movie", title: "High Dup", popularity: 50 },
        ],
      },
    });
    expect(person.credits.map((c) => c.id)).toEqual([2, 1]);
  });

  test("CP49/R6.3-R7.4: new TMDB proxy routes cache responses and reject invalid ids with 400", async () => {
    const stub = makeTmdbStub();
    const cache = new TtlCache<unknown>();

    const rec1 = await handleTmdb(new Request("http://localhost/api/tmdb/movie/550/recommendations"), { env: ENV, fetchImpl: stub.fetchImpl, cache });
    expect(rec1.status).toBe(200);
    const rec2 = await handleTmdb(new Request("http://localhost/api/tmdb/movie/550/recommendations"), { env: ENV, fetchImpl: stub.fetchImpl, cache });
    expect(rec2.status).toBe(200);
    expect(stub.getFetches()).toBe(1);

    const epRes = await handleTmdb(new Request("http://localhost/api/tmdb/tv/1396/season/1"), { env: ENV, fetchImpl: stub.fetchImpl, cache });
    expect(epRes.status).toBe(200);
    const epJson = (await epRes.json()) as { episodes: { episodeNumber: number }[] };
    expect(epJson.episodes.map((e) => e.episodeNumber)).toEqual([1, 2]);

    const personRes = await handleTmdb(new Request("http://localhost/api/tmdb/person/287"), { env: ENV, fetchImpl: stub.fetchImpl, cache });
    expect(personRes.status).toBe(200);
    const personJson = (await personRes.json()) as { name: string };
    expect(personJson.name).toBe("Brad Pitt");

    for (const badPath of [
      "/api/tmdb/movie/abc/recommendations",
      "/api/tmdb/tv/1396/season/-1",
      "/api/tmdb/person/0",
    ]) {
      const bad = await handleTmdb(new Request(`http://localhost${badPath}`), { env: ENV, fetchImpl: stub.fetchImpl, cache });
      expect(bad.status).toBe(400);
    }
  });
});

describe("CP50 — episode query builder & person credits filter (R7.3, R7.5)", () => {
  test("CP50/R7.3: buildEpisodeQuery zero-pads season and episode as S01E03", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99 }),
        fc.integer({ min: 0, max: 99 }),
        (season, episode) => {
          const out = buildEpisodeQuery("Breaking Bad", season, episode);
          const s = String(season).padStart(2, "0");
          const e = String(episode).padStart(2, "0");
          expect(out).toBe(`Breaking Bad S${s}E${e}`);
        },
      ),
    );
  });

  test("CP50/R7.5: filterPersonCredits partitions All/Movies/TV accurately", () => {
    const credits = [
      { id: 1, mediaType: "movie", title: "A" },
      { id: 2, mediaType: "tv", title: "B" },
      { id: 3, mediaType: "movie", title: "C" },
    ];
    expect(filterPersonCredits(credits, "all").length).toBe(3);
    expect(filterPersonCredits(credits, "movie").map((c: { id: number }) => c.id)).toEqual([1, 3]);
    expect(filterPersonCredits(credits, "tv").map((c: { id: number }) => c.id)).toEqual([2]);
  });
});
