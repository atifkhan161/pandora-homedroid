import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { buildTorrentQuery, deriveSeasons, mapQbtError, searchOutcomeState } from "../../public/js/detail.js";

const cleanTitle = fc
  .array(fc.stringMatching(/^[A-Za-z0-9'&-]{1,10}$/), {
    minLength: 1,
    maxLength: 4,
  })
  .map((words) => words.join(" "));

const yearArb = fc.integer({ min: 1870, max: 2100 });
const seasonArb = fc.integer({ min: 0, max: 99 });

describe("CP19 — torrent search prefill builder (R7.2, R7.3)", () => {
  test("CP19/R7.3: movie prefill is `Title Year` for any title and year", () => {
    fc.assert(
      fc.property(cleanTitle, yearArb, (title, year) => {
        expect(
          buildTorrentQuery({ mediaType: "movie", title, year }),
        ).toBe(`${title} ${year}`);
      }),
    );
  });

  test("CP19/R7.3: movie prefill without a year is the trimmed title", () => {
    fc.assert(
      fc.property(cleanTitle, (title) => {
        expect(buildTorrentQuery({ mediaType: "movie", title })).toBe(title);
        expect(
          buildTorrentQuery({ mediaType: "movie", title: `  ${title}   ` }),
        ).toBe(title);
      }),
    );
  });

  test("CP19/R7.2–R7.3: TV prefill is `Title S01` with a zero-padded season", () => {
    fc.assert(
      fc.property(cleanTitle, seasonArb, (title, season) => {
        const padded = String(season).padStart(2, "0");
        expect(buildTorrentQuery({ mediaType: "tv", title, season })).toBe(
          `${title} S${padded}`,
        );
      }),
    );
  });

  test("CP19 examples: Alien 1979, Severance S01, season 12", () => {
    expect(
      buildTorrentQuery({ mediaType: "movie", title: "Alien", year: 1979 }),
    ).toBe("Alien 1979");
    expect(
      buildTorrentQuery({ mediaType: "tv", title: "Severance", season: 1 }),
    ).toBe("Severance S01");
    expect(
      buildTorrentQuery({ mediaType: "tv", title: "Severance", season: 12 }),
    ).toBe("Severance S12");
    expect(
      buildTorrentQuery({ mediaType: "movie", title: "  Dune   Part Two ", year: "2024" }),
    ).toBe("Dune Part Two 2024");
  });
});

const rawSeasonArb = fc.record({
  seasonNumber: fc.integer({ min: 0, max: 40 }),
  name: fc.oneof(
    fc.constant(""),
    fc.constant("   "),
    fc.stringMatching(/^[A-Za-z0-9 ]{1,16}$/),
  ),
  episodeCount: fc.integer({ min: 0, max: 200 }),
  airDate: fc.oneof(fc.constant(null), fc.constant("2020-01-01")),
  posterPath: fc.oneof(fc.constant(null), fc.constant("/p.jpg")),
});

describe("CP19 — season list derivation (R7.2)", () => {
  test("CP19/R7.2: seasons are sorted, unique, and get fallback names", () => {
    fc.assert(
      fc.property(
        fc.array(rawSeasonArb, { minLength: 0, maxLength: 14 }),
        (rawSeasons) => {
          const result = deriveSeasons(rawSeasons);
          const numbers = result.map((s: { seasonNumber: number }) => s.seasonNumber);

          // Unique and sorted ascending.
          expect(new Set(numbers).size).toBe(numbers.length);
          for (let i = 1; i < numbers.length; i += 1) {
            expect(numbers[i]).toBeGreaterThan(numbers[i - 1]!);
          }

          // Every valid season in input is represented exactly once.
          const expectedNumbers = [...new Set(rawSeasons.map((s) => s.seasonNumber))].sort(
            (a, b) => a - b,
          );
          expect(numbers).toEqual(expectedNumbers);

          for (const season of result) {
            const source = rawSeasons.find(
              (raw) => raw.seasonNumber === season.seasonNumber,
            )!;
            const trimmed = source.name.trim();
            expect(season.name).toBe(trimmed === "" ? `Season ${source.seasonNumber}` : trimmed);
            expect(season.episodeCount).toBe(source.episodeCount);
            expect(season.airDate).toBe(source.airDate);
          }
        },
      ),
    );
  });

  test("CP19/R7.2: malformed season entries are ignored", () => {
    expect(deriveSeasons(null)).toEqual([]);
    expect(deriveSeasons([null, {}, { seasonNumber: "1" }, { seasonNumber: -1 }])).toEqual([]);
    const out = deriveSeasons([
      { seasonNumber: 2, name: " Season Two ", episodeCount: 9, airDate: "2021-01-01" },
      { seasonNumber: 1, name: "", episodeCount: -4, airDate: null },
    ]);
    expect(out).toEqual([
      { seasonNumber: 1, name: "Season 1", episodeCount: 0, airDate: null },
      { seasonNumber: 2, name: "Season Two", episodeCount: 9, airDate: "2021-01-01" },
    ]);
  });
});

const errorCodeArb = fc.constantFrom(
  "qbt_not_configured",
  "no_plugins",
  "qbt_unreachable",
  "search_slots_full",
  "qbt_auth_failed",
  "qbt_error",
  undefined,
);

const expectedKindByCode: Record<string, string> = {
  qbt_not_configured: "unconfigured",
  no_plugins: "no-plugins",
  qbt_unreachable: "unreachable",
  search_slots_full: "slots-full",
  qbt_auth_failed: "auth",
  qbt_error: "error",
};

describe("CP19 — qBittorrent error mapping and search states (R7.3)", () => {
  test("CP19/R7.3: every qBittorrent error state maps to a kind, message and link", () => {
    fc.assert(
      fc.property(
        fc.record({
          code: errorCodeArb,
          status: fc.constantFrom(0, 400, 401, 403, 409, 500, 502, 503),
          message: fc.string({ minLength: 0, maxLength: 60 }),
        }),
        ({ code, status, message }) => {
          const mapped = mapQbtError({ code, status, message });
          const expectedKind = code
            ? expectedKindByCode[code]!
            : status === 409
              ? "slots-full"
              : status === 401 || status === 403
                ? "auth"
                : "error";
          expect(mapped.kind).toBe(expectedKind);
          expect(typeof mapped.title).toBe("string");
          expect(mapped.title.length).toBeGreaterThan(0);
          expect(typeof mapped.message).toBe("string");
          expect(mapped.message.length).toBeGreaterThan(0);
          if (mapped.kind === "unconfigured" || mapped.kind === "auth") {
            expect(mapped.link).toEqual({ href: "/settings", label: "Open Settings" });
          } else if (mapped.kind === "no-plugins") {
            expect(mapped.link).toEqual({ href: "/torrents", label: "Open Torrents" });
          } else {
            expect(mapped.link).toBeNull();
          }
        },
      ),
    );
  });

  test("CP19/R7.3: 409 slots full, no plugins, unconfigured, unreachable and unknown states", () => {
    expect(mapQbtError({ code: "search_slots_full", status: 409 }).kind).toBe("slots-full");
    expect(mapQbtError({ code: "search_slots_full" }).title).toMatch(/slot|search/i);
    expect(mapQbtError({ code: "no_plugins" })).toMatchObject({
      kind: "no-plugins",
      link: { href: "/torrents", label: "Open Torrents" },
    });
    expect(mapQbtError({ code: "qbt_not_configured" })).toMatchObject({
      kind: "unconfigured",
      link: { href: "/settings", label: "Open Settings" },
    });
    expect(mapQbtError({ code: "qbt_unreachable" }).kind).toBe("unreachable");
    expect(mapQbtError({ code: "qbt_auth_failed" }).kind).toBe("auth");
    expect(mapQbtError(new Error("boom")).kind).toBe("error");
    expect(mapQbtError(null).kind).toBe("error");
    expect(mapQbtError({ message: "  " }).message.length).toBeGreaterThan(0);
  });

  test("CP19/R7.3: empty and partial outcomes are distinguished for any result count", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6 }),
        fc.boolean(),
        (count, partial) => {
          const results = Array.from({ length: count }, (_, i) => ({ fileName: `r${i}` }));
          const expected = count === 0 ? "empty" : partial ? "partial" : "results";
          expect(searchOutcomeState({ results, partial })).toBe(expected);
        },
      ),
    );
  });
});
