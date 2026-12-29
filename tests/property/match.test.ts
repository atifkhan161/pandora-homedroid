import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  MAX_RESULTS,
  STOP_WORDS,
  filterAndRank,
  normalizeName,
  tokenize,
  type RankedResult,
} from "../../server/lib/match.ts";

function rawResult(
  fileName: string,
  seeders = 0,
  leechers = 0,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    fileName,
    fileSize: 1024,
    fileUrl: "http://example.test/file.torrent",
    descrLink: "http://example.test/desc",
    siteUrl: "http://example.test",
    nbSeeders: seeders,
    nbLeechers: leechers,
    ...extra,
  };
}

function significant(title: string): string[] {
  return tokenize(title).filter(
    (token) => token.length >= 2 && !STOP_WORDS.has(token),
  );
}

function tokenPresent(token: string, fileTokens: string[]): boolean {
  return fileTokens.some(
    (fileToken) =>
      fileToken === token ||
      fileToken.startsWith(token) ||
      token.startsWith(fileToken),
  );
}

const ROW_KEYS = [
  "descrLink",
  "fileName",
  "fileUrl",
  "leechers",
  "pluginName",
  "score",
  "seeders",
  "siteUrl",
  "sizeBytes",
];

// ---------- CP14 — title filter/rank (R4.3) ----------

describe("CP14 — normalizeName (R4.3)", () => {
  test("CP14/R4.3: normalizeName is idempotent and strips case/punctuation/diacritics", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (input) => {
        const once = normalizeName(input);
        const twice = normalizeName(once);
        expect(twice).toBe(once);
        expect(once).toBe(once.toLowerCase());
        expect(once).toBe(once.trim());
        expect(once.includes("  ")).toBe(false);
        expect(once).not.toMatch(/[._\-[\]():,'"!?]/);
        expect(once).not.toMatch(/[\u0300-\u036f]/);
      }),
      { numRuns: 100 },
    );

    expect(normalizeName("Amélie")).toBe("amelie");
    expect(normalizeName("Pokémon")).toBe("pokemon");
    expect(normalizeName("  Spider-Man: No_Way [Home] (2002) ")).toBe(
      "spider man no way home 2002",
    );
    expect(normalizeName("Café.Society.2023")).toBe("cafe society 2023");
    expect(normalizeName("")).toBe("");
    expect(normalizeName(null as unknown as string)).toBe("");
    expect(normalizeName(undefined as unknown as string)).toBe("");
    expect(normalizeName(123 as unknown as string)).toBe("");
  });

  test("CP14/R4.3: tokenize splits normalized input and ignores extra whitespace", () => {
    expect(tokenize("The.Matrix_[1999]")).toEqual(["the", "matrix", "1999"]);
    expect(tokenize("  ")).toEqual([]);
    expect(tokenize(null as unknown as string)).toEqual([]);
  });
});

describe("CP14 — filterAndRank properties (R4.3)", () => {
  test("CP14/R4.3: returned rows only contain matching titles and every significant token is present", () => {
    const titleArb = fc.constantFrom(
      "The Matrix",
      "Spider Man",
      "Amélie",
      "Dune",
      "Breaking Bad",
      "It",
    );
    const noiseArb = fc.array(
      fc.constantFrom(
        "1080p",
        "720p",
        "BluRay",
        "x264",
        "WEB-DL",
        "HDR",
        "YIFY",
        "complete",
      ),
      { maxLength: 4 },
    );
    const resultArb = fc.record({
      fileName: fc.tuple(titleArb, noiseArb, fc.integer({ min: 1950, max: 2030 })).map(
        ([title, noise, year]) => `${title.replace(/\s+/g, ".")}.${year}.${noise.join(".")}`,
      ),
      seeders: fc.integer({ min: 0, max: 5000 }),
      leechers: fc.integer({ min: 0, max: 2000 }),
    });

    fc.assert(
      fc.property(
        titleArb,
        fc.array(resultArb, { maxLength: 30 }),
        fc.array(
          fc.constantFrom(
            "Totally.Unrelated.Release",
            "Another.Movie.2020.1080p",
            "Matrix.Reloaded.2003",
            "Spider.Verse.2018",
          ),
          { maxLength: 10 },
        ),
        (title, generated, distractors) => {
          const input: Record<string, unknown>[] = [
            ...generated.map((item) =>
              rawResult(item.fileName, item.seeders, item.leechers),
            ),
            ...distractors.map((fileName, i) => rawResult(fileName, 100000 + i, 0)),
          ];
          const rows = filterAndRank(input, { title });
          const sig = significant(title);
          expect(rows.length).toBeLessThanOrEqual(MAX_RESULTS);
          for (const row of rows) {
            const fileTokens = tokenize(row.fileName);
            for (const token of sig) {
              expect(tokenPresent(token, fileTokens)).toBe(true);
            }
          }
          // Matching rows were not silently dropped.
          const expectedMatches = input.filter((item) => {
            const fileTokens = tokenize(item.fileName as string);
            return sig.every((token) => tokenPresent(token, fileTokens));
          }).length;
          expect(rows.length).toBe(Math.min(expectedMatches, MAX_RESULTS));
        },
      ),
      { numRuns: 45 },
    );
  });

  test("CP14/R4.3: rows missing any significant token are dropped", () => {
    const rows = filterAndRank(
      [
        rawResult("The.Matrix.1999.1080p.BluRay", 10),
        rawResult("The.Matrix.Reloaded.2003.1080p", 1000),
        rawResult("Matrix.1999.DVDRip", 5),
        rawResult("The.Matrix.Revolutions.2003", 900),
        rawResult("Unrelated.1999", 5000),
      ],
      { title: "The Matrix", year: 1999 },
    );
    // "Reloaded" / "Revolutions" still match the title tokens "matrix" (the is a stop-word).
    expect(rows.map((r) => r.fileName)).toContain("The.Matrix.1999.1080p.BluRay");
    expect(rows.map((r) => r.fileName)).toContain("The.Matrix.Reloaded.2003.1080p");
    expect(rows.map((r) => r.fileName)).toContain("Matrix.1999.DVDRip");
    expect(rows.map((r) => r.fileName)).not.toContain("Unrelated.1999");
    // Year 1999 gets a boost and rises above higher-seeded 2003 releases.
    expect(rows[0]!.fileName).toBe("The.Matrix.1999.1080p.BluRay");
  });

  test("CP14/R4.3: Spiderman vs Spider Man prefix matching", () => {
    const compact = filterAndRank(
      [rawResult("Spider.Man.2002.1080p.BluRay", 10)],
      { title: "Spiderman", year: 2002 },
    );
    expect(compact.length).toBe(1);

    const spaced = filterAndRank(
      [rawResult("Spiderman.2002.1080p.BluRay", 10)],
      { title: "Spider Man", year: 2002 },
    );
    // "man" is a token of the title and must match a filename token; the
    // compact filename is handled via the joined-title fallback.
    expect(spaced.length).toBe(1);
  });

  test("CP14/R4.3: returned rows have the full row shape and normalized fields", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9 ._-]{0,60}$/),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.option(fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/), { nil: undefined }),
        (fileName, seeders, leechers, engineName) => {
          const rows = filterAndRank(
            [rawResult(fileName, seeders, leechers, { engineName })],
            { title: "" },
          );
          expect(rows.length).toBe(1);
          const row = rows[0]!;
          expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
          expect(typeof row.fileName).toBe("string");
          expect(row.sizeBytes).toBe(1024);
          expect(row.seeders).toBe(seeders);
          expect(row.leechers).toBe(leechers);
          expect(row.siteUrl).toBe("http://example.test");
          expect(row.descrLink).toBe("http://example.test/desc");
          expect(row.fileUrl).toBe("http://example.test/file.torrent");
          expect(row.pluginName).toBe(engineName ?? null);
          expect(Number.isFinite(row.score)).toBe(true);
        },
      ),
      { numRuns: 30 },
    );
  });

  test("CP14/R4.3: sorted by score then seeders then leechers descending", () => {
    const seedsArb = fc.array(
      fc.record({
        suffix: fc.constantFrom("1080p", "720p", "BluRay x264", "WEB-DL", "HDR"),
        seeders: fc.integer({ min: 0, max: 100 }),
        leechers: fc.integer({ min: 0, max: 100 }),
      }),
      { minLength: 1, maxLength: 25 },
    );
    fc.assert(
      fc.property(seedsArb, (items) => {
        const input = items.map((item, index) =>
          rawResult(`The.Matrix.1999.${item.suffix}.${index}`, item.seeders, item.leechers),
        );
        const rows = filterAndRank(input, { title: "The Matrix", year: 1999 });
        for (let i = 1; i < rows.length; i += 1) {
          const prev = rows[i - 1]!;
          const curr = rows[i]!;
          expect(prev.score).toBeGreaterThanOrEqual(curr.score);
          if (prev.score === curr.score) {
            expect(prev.seeders).toBeGreaterThanOrEqual(curr.seeders);
            if (prev.seeders === curr.seeders) {
              expect(prev.leechers).toBeGreaterThanOrEqual(curr.leechers);
            }
          }
        }
      }),
      { numRuns: 40 },
    );
  });

  test("CP14/R4.3: output is capped at 50 rows", () => {
    const input = Array.from({ length: 120 }, (_, i) =>
      rawResult(`The.Matrix.1999.Release.${i}.1080p`, i),
    );
    const rows = filterAndRank(input, { title: "The Matrix", year: 1999 });
    expect(rows.length).toBe(MAX_RESULTS);
    expect(rows[0]!.seeders).toBe(119);
    expect(rows[49]!.seeders).toBe(70);
  });

  test("CP14/R4.3: year boost rewards a standalone year token only", () => {
    const withYear = filterAndRank(
      [
        rawResult("Dune.1984.1080p.BluRay.x264", 500),
        rawResult("Dune.2021.1080p.WEB-DL", 5),
        rawResult("Dune.20210.1080p", 5),
      ],
      { title: "Dune", year: 2021 },
    );
    expect(withYear[0]!.fileName).toBe("Dune.2021.1080p.WEB-DL");
    expect(withYear[1]!.fileName).toBe("Dune.1984.1080p.BluRay.x264");
    expect(withYear[2]!.fileName).toBe("Dune.20210.1080p");

    const scoresByFile = new Map(withYear.map((r) => [r.fileName, r.score]));
    expect(scoresByFile.get("Dune.2021.1080p.WEB-DL")!).toBeGreaterThan(
      scoresByFile.get("Dune.20210.1080p")!,
    );
  });

  test("CP14/R4.3: title-match strength outranks a year or season boost", () => {
    const rows = filterAndRank(
      [
        rawResult("Spider.Manning.2002.1080p", 1000),
        rawResult("Spider.Man.1999.1080p", 1),
      ],
      { title: "Spider Man", year: 2002 },
    );
    expect(rows.length).toBe(2);
    expect(rows[0]!.fileName).toBe("Spider.Man.1999.1080p");
    expect(rows[1]!.fileName).toBe("Spider.Manning.2002.1080p");
    expect(rows[0]!.score).toBeGreaterThan(rows[1]!.score);
  });

  test("CP14/R4.3: season markers boost and sink non-matching seasons when markers exist", () => {
    const markers = [
      "Show.S01.1080p.WEB-DL",
      "Show.S1.720p",
      "Show.S01E05.1080p",
      "Show.Season.1.1080p",
      "Show.1x03.1080p",
    ];
    const input = [
      rawResult("Show.S02.1080p", 900),
      rawResult("Show.S10.1080p", 800),
      rawResult("Show.Season.10.1080p", 700),
      rawResult("Show.10x03.1080p", 600),
      ...markers.map((name) => rawResult(name, 1)),
    ];
    const rows = filterAndRank(input, { title: "Show", season: 1 });
    expect(rows.length).toBe(input.length);
    const matchedNames = new Set(markers);
    const firstFive = rows.slice(0, 5).map((r) => r.fileName).sort();
    expect(firstFive).toEqual([...markers].sort());
    // Non-matching rows all sink below matching rows even with high seeders.
    for (const row of rows.slice(5)) {
      expect(matchedNames.has(row.fileName)).toBe(false);
    }
    // Within the matching rows, seeders still order ties after score.
    const top = rows[0]!;
    expect(matchedNames.has(top.fileName)).toBe(true);
  });

  test("CP14/R4.3: when no result carries the season marker ordering falls back to score/seeders", () => {
    const rows = filterAndRank(
      [
        rawResult("Show.Complete.1080p", 10),
        rawResult("Show.BluRay.1080p", 500),
      ],
      { title: "Show", season: 2 },
    );
    expect(rows.map((r) => r.fileName)).toEqual([
      "Show.BluRay.1080p",
      "Show.Complete.1080p",
    ]);
  });

  test("CP14/R4.3: safe on empty and short input", () => {
    expect(filterAndRank([], { title: "The Matrix" })).toEqual([]);
    expect(filterAndRank(null as unknown as unknown[], { title: "x" })).toEqual([]);
    expect(filterAndRank(undefined as unknown as unknown[], { title: "x" })).toEqual([]);
    expect(
      filterAndRank([null, 42, "junk", rawResult("It.2017.1080p", 3)], {
        title: "It",
      }).length,
    ).toBe(1);
    expect(filterAndRank([rawResult("Anything", 7)], { title: "A" })).toHaveLength(1);
    expect(filterAndRank([rawResult("", 1)], { title: "" })).toHaveLength(1);
    expect(filterAndRank([rawResult("X", 1)], { title: "???" })).toHaveLength(1);
    const rows = filterAndRank([rawResult("It.2017", 1)], { title: "It" });
    expect(rows.every((r: RankedResult) => typeof r.score === "number")).toBe(true);
  });
});

describe("CP47 — episode-aware torrent matching (R7.3)", () => {
  test("CP47/R7.3: boosts exact SxxEyy match and rejects clearly mismatched episode tags", () => {
    const results = [
      rawResult("Breaking.Bad.S01E03.1080p.BluRay", 20, 5),
      rawResult("Breaking.Bad.S01E04.1080p.BluRay", 500, 10),
      rawResult("Breaking.Bad.S01.COMPLETE.1080p", 50, 2),
    ];
    const ranked = filterAndRank(results, {
      title: "Breaking Bad",
      season: 1,
      episode: 3,
    });
    expect(ranked[0]?.fileName).toContain("S01E03");
    expect(ranked.some((r) => r.fileName.includes("S01E04"))).toBe(false);
    expect(ranked.some((r) => r.fileName.includes("COMPLETE"))).toBe(true);
  });
});
