import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { MOVIE_FILTERS, TV_FILTERS, MOVIE_FILTER_KEYS, TV_FILTER_KEYS } from "../../public/js/format.js";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { MAX_PAGE, BROWSE_FILTERS, DISCOVER_SORTS, DISCOVER_YEAR_RANGE, createListState, resetListState, applyListPage, setListLoading, setListError, createListCache, buildDiscoverQuery, discoverQueryKey } from "../../public/js/list.js";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { MAX_RECENT_SEARCHES, addRecentSearch, parseRecentSearches, serializeRecentSearches } from "../../public/js/pages/search.js";

type Item = { id: number; title: string };

type Op =
  | { kind: "page"; key: string; page: number; totalPages: number; results: Item[] }
  | { kind: "reset"; key: string };

type Model = {
  key: string;
  items: Item[];
  ids: Set<number>;
  page: number;
  totalPages: number;
  exhausted: boolean;
};

const KEYS = ["movie:popular", "movie:top-rated", "tv:popular"];

function emptyModel(key: string): Model {
  return {
    key,
    items: [],
    ids: new Set(),
    page: 0,
    totalPages: 0,
    exhausted: false,
  };
}

function referenceStep(model: Model, op: Op): Model {
  if (op.kind === "reset") {
    if (model.key === op.key) return model;
    return emptyModel(op.key);
  }
  const base = model.key === op.key ? model : emptyModel(op.key);
  const page = Math.min(Math.max(1, Math.trunc(op.page)), 500);
  const totalPages = Math.min(Math.max(0, Math.trunc(op.totalPages)), 500);
  const items = [...base.items];
  const ids = new Set(base.ids);
  for (const item of op.results) {
    if (!ids.has(item.id)) {
      ids.add(item.id);
      items.push(item);
    }
  }
  return {
    key: op.key,
    items,
    ids,
    page,
    totalPages,
    exhausted: page >= totalPages || page >= 500,
  };
}

const itemArb: fc.Arbitrary<Item> = fc.record({
  id: fc.integer({ min: 1, max: 12 }),
  title: fc.string({ minLength: 0, maxLength: 12 }),
});

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant("reset" as const),
    key: fc.constantFrom(...KEYS),
  }),
  fc.record({
    kind: fc.constant("page" as const),
    key: fc.constantFrom(...KEYS),
    page: fc.integer({ min: 1, max: 6 }),
    totalPages: fc.oneof(
      fc.integer({ min: 0, max: 8 }),
      fc.constant(500),
      fc.constant(900),
    ),
    results: fc.array(itemArb, { minLength: 0, maxLength: 4 }),
  }),
);

describe("CP20 — list reducer stateful model (R6.1–R6.3)", () => {
  test("CP20/R6.1–R6.3: reducer matches the reference model across operation sequences", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...KEYS),
        fc.array(opArb, { minLength: 0, maxLength: 30 }),
        (initialKey, ops) => {
          let state = createListState(initialKey);
          let model = emptyModel(initialKey);

          for (const op of ops) {
            if (op.kind === "reset") {
              state = resetListState(state, op.key);
            } else {
              state = applyListPage(state, op);
            }
            model = referenceStep(model, op);

            expect(state.key).toBe(model.key);
            expect(state.items.map((item: Item) => item.id)).toEqual(
              model.items.map((item) => item.id),
            );
            expect(state.page).toBe(model.page);
            expect(state.totalPages).toBe(model.totalPages);
            expect(state.exhausted).toBe(model.exhausted);

            // Invariant: no duplicate ids ever survive in the list.
            const ids = state.items.map((item: Item) => item.id);
            expect(new Set(ids).size).toBe(ids.length);
            // Invariant: pagination never exceeds TMDB's 500-page cap.
            expect(state.page).toBeLessThanOrEqual(MAX_PAGE);
            expect(state.totalPages).toBeLessThanOrEqual(MAX_PAGE);
          }
        },
      ),
    );
  });

  test("CP20/R6.1–R6.3: dedupes by id within a page and across pages", () => {
    let state = createListState("movie:popular");
    state = applyListPage(state, {
      key: "movie:popular",
      page: 1,
      totalPages: 3,
      results: [
        { id: 1, title: "A" },
        { id: 2, title: "B" },
        { id: 1, title: "A duplicate" },
      ],
    });
    expect(state.items.map((item: Item) => item.id)).toEqual([1, 2]);
    expect(state.exhausted).toBe(false);

    state = applyListPage(state, {
      key: "movie:popular",
      page: 2,
      totalPages: 3,
      results: [
        { id: 2, title: "B again" },
        { id: 3, title: "C" },
      ],
    });
    expect(state.items.map((item: Item) => item.id)).toEqual([1, 2, 3]);
    expect(state.page).toBe(2);
    expect(state.exhausted).toBe(false);
  });

  test("CP20/R6.1–R6.3: stops at totalPages and at the 500-page cap", () => {
    const atEnd = applyListPage(createListState("movie:popular"), {
      key: "movie:popular",
      page: 3,
      totalPages: 3,
      results: [{ id: 1, title: "A" }],
    });
    expect(atEnd.exhausted).toBe(true);

    const beforeEnd = applyListPage(createListState("movie:popular"), {
      key: "movie:popular",
      page: 2,
      totalPages: 3,
      results: [{ id: 1, title: "A" }],
    });
    expect(beforeEnd.exhausted).toBe(false);

    const capped = applyListPage(createListState("movie:popular"), {
      key: "movie:popular",
      page: 500,
      totalPages: 900,
      results: [{ id: 1, title: "A" }],
    });
    expect(capped.page).toBe(500);
    expect(capped.totalPages).toBe(500);
    expect(capped.exhausted).toBe(true);

    const empty = applyListPage(createListState("movie:popular"), {
      key: "movie:popular",
      page: 1,
      totalPages: 0,
      results: [],
    });
    expect(empty.items).toEqual([]);
    expect(empty.exhausted).toBe(true);
  });

  test("CP20/R6.1–R6.3: resets on filter change and is idempotent for the same key", () => {
    const first = applyListPage(createListState("movie:popular"), {
      key: "movie:popular",
      page: 1,
      totalPages: 5,
      results: [{ id: 1, title: "A" }],
    });
    const same = resetListState(first, "movie:popular");
    expect(same).toBe(first);

    const changed = resetListState(first, "movie:top-rated");
    expect(changed.key).toBe("movie:top-rated");
    expect(changed.items).toEqual([]);
    expect(changed.page).toBe(0);
    expect(changed.exhausted).toBe(false);

    // A page for a different key also resets before appending.
    const switched = applyListPage(first, {
      key: "tv:popular",
      page: 1,
      totalPages: 2,
      results: [{ id: 9, title: "TV" }],
    });
    expect(switched.key).toBe("tv:popular");
    expect(switched.items.map((item: Item) => item.id)).toEqual([9]);
  });

  test("CP20/R6.1–R6.3: loading/error status transitions keep existing items", () => {
    const loaded = applyListPage(createListState("movie:popular"), {
      key: "movie:popular",
      page: 1,
      totalPages: 5,
      results: [{ id: 1, title: "A" }],
    });
    expect(loaded.status).toBe("ready");

    const loading = setListLoading(loaded);
    expect(loading.status).toBe("loading");
    expect(loading.items).toEqual(loaded.items);

    const failed = setListError(loading, "Network down");
    expect(failed.status).toBe("error");
    expect(failed.error).toBe("Network down");
    expect(failed.items).toEqual(loaded.items);

    const recovered = applyListPage(failed, {
      key: "movie:popular",
      page: 2,
      totalPages: 5,
      results: [{ id: 2, title: "B" }],
    });
    expect(recovered.status).toBe("ready");
    expect(recovered.error).toBeNull();
    expect(recovered.items.map((item: Item) => item.id)).toEqual([1, 2]);
  });

  test("CP20/R6.1–R6.3: per-filter cache stores and restores list state", () => {
    fc.assert(
      fc.property(
        fc.array(opArb, { minLength: 0, maxLength: 25 }),
        (ops) => {
          const cache = createListCache();
          const latest = new Map<string, ReturnType<typeof createListState>>();
          let state = createListState(KEYS[0]!);

          for (const op of ops) {
            if (op.kind === "reset") {
              state = resetListState(state, op.key);
            } else {
              state = applyListPage(state, op);
            }
            cache.set(state.key, state);
            latest.set(state.key, state);
          }

          for (const [key, expected] of latest) {
            expect(cache.has(key)).toBe(true);
            expect(cache.get(key)).toBe(expected);
          }
          expect(cache.size).toBe(latest.size);

          // Returning to a cached filter restores the exact prior state.
          const firstKey = KEYS[0]!;
          const cached = cache.get(firstKey);
          if (cached) {
            const restored = resetListState(state, firstKey);
            if (state.key === firstKey) {
              expect(restored).toBe(state);
            } else {
              expect(restored.items).toEqual([]);
            }
          }
        },
      ),
    );
  });
});

describe("CP20 — browse filter definitions and discover query builder (R6.1–R6.3)", () => {
  test("CP20/R6.1–R6.2: filter definitions cover every movie and TV filter", () => {
    expect(BROWSE_FILTERS.movie.map((f: { key: string }) => f.key)).toEqual(
      MOVIE_FILTER_KEYS,
    );
    expect(BROWSE_FILTERS.tv.map((f: { key: string }) => f.key)).toEqual(
      TV_FILTER_KEYS,
    );
    expect(MOVIE_FILTER_KEYS).toContain("discover");
    expect(TV_FILTER_KEYS).toContain("discover");
    for (const list of [MOVIE_FILTERS, TV_FILTERS]) {
      for (const def of list) {
        expect(typeof def.label).toBe("string");
        expect(def.label.length).toBeGreaterThan(0);
      }
    }
    expect(DISCOVER_SORTS.movie).toEqual([
      "popularity.desc",
      "vote_average.desc",
      "primary_release_date.desc",
    ]);
    expect(DISCOVER_SORTS.tv).toEqual([
      "popularity.desc",
      "vote_average.desc",
      "first_air_date.desc",
    ]);
    expect(DISCOVER_YEAR_RANGE).toEqual({ min: 1870, max: 2100 });
  });

  test("CP20/R6.1–R6.2: valid discover inputs map to allowlisted query params", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("movie" as const, "tv" as const),
        fc.uniqueArray(fc.integer({ min: 1, max: 100000 }), {
          minLength: 0,
          maxLength: 4,
        }),
        fc.integer({ min: 1870, max: 2100 }),
        fc.integer({ min: 0, max: 100 }).map((n) => n / 10),
        (type, genres, year, rating) => {
          const sort = DISCOVER_SORTS[type][0]!;
          const query = buildDiscoverQuery(type, {
            genres,
            year,
            rating,
            sort,
          });
          const yearKey =
            type === "movie" ? "primary_release_year" : "first_air_date_year";
          const expected: Record<string, string> = {
            sort_by: sort,
          };
          if (genres.length > 0) expected.with_genres = genres.join(",");
          expected[yearKey] = String(year);
          expected["vote_average.gte"] = String(rating);
          expect(query).toEqual(expected);

          // Every emitted key is allowlisted for the type.
          const allowed =
            type === "movie"
              ? [
                  "with_genres",
                  "primary_release_year",
                  "vote_average.gte",
                  "sort_by",
                ]
              : [
                  "with_genres",
                  "first_air_date_year",
                  "vote_average.gte",
                  "sort_by",
                ];
          for (const key of Object.keys(query)) {
            expect(allowed).toContain(key);
          }
          if (query.with_genres !== undefined) {
            expect(query.with_genres).toMatch(/^\d+(?:,\d+)*$/);
          }
          if (query[yearKey] !== undefined) {
            expect(query[yearKey]).toMatch(/^\d{4}$/);
          }
          if (query["vote_average.gte"] !== undefined) {
            const value = Number(query["vote_average.gte"]);
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(10);
          }
          expect(DISCOVER_SORTS[type]).toContain(query.sort_by);
        },
      ),
    );
  });

  test("CP20/R6.1–R6.2: invalid discover inputs are dropped, never forwarded", () => {
    const arbitraryValue = fc.oneof(
      fc.string(),
      fc.integer(),
      fc.double(),
      fc.boolean(),
      fc.constant(null),
      fc.constant(undefined),
      fc.array(fc.oneof(fc.string(), fc.integer(), fc.double()), {
        maxLength: 4,
      }),
    );
    fc.assert(
      fc.property(
        fc.constantFrom("movie" as const, "tv" as const),
        fc.record({
          genres: arbitraryValue,
          year: arbitraryValue,
          rating: arbitraryValue,
          sort: arbitraryValue,
          extra: arbitraryValue,
        }),
        (type, filters) => {
          const query = buildDiscoverQuery(type, filters);
          const yearKey =
            type === "movie" ? "primary_release_year" : "first_air_date_year";
          const allowed = new Set([
            "with_genres",
            yearKey,
            "vote_average.gte",
            "sort_by",
          ]);
          for (const key of Object.keys(query)) {
            expect(allowed.has(key)).toBe(true);
          }
          if (query.with_genres !== undefined) {
            expect(query.with_genres).toMatch(/^\d+(?:,\d+)*$/);
          }
          if (query[yearKey] !== undefined) {
            expect(query[yearKey]).toMatch(/^\d{4}$/);
            const year = Number(query[yearKey]);
            expect(year).toBeGreaterThanOrEqual(1870);
            expect(year).toBeLessThanOrEqual(2100);
          }
          if (query["vote_average.gte"] !== undefined) {
            const rating = Number(query["vote_average.gte"]);
            expect(rating).toBeGreaterThanOrEqual(0);
            expect(rating).toBeLessThanOrEqual(10);
          }
          if (query.sort_by !== undefined) {
            expect(DISCOVER_SORTS[type]).toContain(query.sort_by);
          }
        },
      ),
    );

    expect(buildDiscoverQuery("movie", {})).toEqual({});
    expect(buildDiscoverQuery("movie", null)).toEqual({});
    expect(buildDiscoverQuery("tv", "garbage")).toEqual({});
    expect(
      buildDiscoverQuery("movie", {
        genres: ["x", -1, 0, 1.5],
        year: 1800,
        rating: 11,
        sort: "bogus",
      }),
    ).toEqual({});
    expect(
      buildDiscoverQuery("tv", {
        genres: "28,12",
        year: "2024",
        rating: "7.5",
        sort: "first_air_date.desc",
      }),
    ).toEqual({
      with_genres: "28,12",
      first_air_date_year: "2024",
      "vote_average.gte": "7.5",
      sort_by: "first_air_date.desc",
    });
    expect(
      buildDiscoverQuery("movie", {
        genres: [28, 12],
        year: 2024,
        rating: 7,
        sort: "primary_release_date.desc",
      }),
    ).toEqual({
      with_genres: "28,12",
      primary_release_year: "2024",
      "vote_average.gte": "7",
      sort_by: "primary_release_date.desc",
    });
  });

  test("CP20/R6.1–R6.2: discover cache keys are deterministic and parameter-sensitive", () => {
    const a = discoverQueryKey("movie", {
      genres: [28],
      year: 2024,
      rating: 7,
      sort: "popularity.desc",
    });
    const b = discoverQueryKey("movie", {
      genres: [28],
      year: 2024,
      rating: 7,
      sort: "popularity.desc",
    });
    const c = discoverQueryKey("movie", {
      genres: [28],
      year: 2023,
      rating: 7,
      sort: "popularity.desc",
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith("movie:discover:")).toBe(true);
    expect(discoverQueryKey("tv", {})).toBe("tv:discover:{}");
  });
});

describe("R6.3 — recent search helpers", () => {
  test("R6.3: addRecentSearch dedupes, orders most-recent-first and caps the list", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            query: fc.constantFrom(
              "a",
              "b",
              "Alien",
              "alien",
              "  Dune  ",
              "Severance",
              "x y",
              "Z",
            ),
            type: fc.constantFrom("movie", "tv"),
          }),
          { maxLength: 20 },
        ),
        (entries) => {
          let list: { query: string; type: string }[] = [];
          for (const entry of entries) {
            list = addRecentSearch(list, entry);
            expect(list.length).toBeLessThanOrEqual(MAX_RECENT_SEARCHES);
            const keys = list.map(
              (item) => `${item.type}:${item.query.trim().toLowerCase()}`,
            );
            expect(new Set(keys).size).toBe(keys.length);
            expect(keys[0]).toBe(
              `${entry.type}:${entry.query.trim().toLowerCase()}`,
            );
          }
        },
      ),
    );

    let list = addRecentSearch([], { query: "  Alien  ", type: "movie" });
    expect(list).toEqual([{ query: "Alien", type: "movie" }]);
    list = addRecentSearch(list, { query: "alien", type: "movie" });
    expect(list).toEqual([{ query: "alien", type: "movie" }]);
    list = addRecentSearch(list, { query: "Alien", type: "tv" });
    expect(list).toEqual([
      { query: "Alien", type: "tv" },
      { query: "alien", type: "movie" },
    ]);
    list = addRecentSearch(list, { query: "   ", type: "movie" });
    expect(list.length).toBe(2);
    list = addRecentSearch(list, { query: "x", type: "bogus" });
    expect(list.length).toBe(2);

    for (let i = 0; i < 12; i += 1) {
      list = addRecentSearch(list, { query: `q${i}`, type: "movie" });
    }
    expect(list.length).toBe(MAX_RECENT_SEARCHES);
    expect(list[0]).toEqual({ query: "q11", type: "movie" });
  });

  test("R6.3: recent searches parse/serialize safely", () => {
    expect(parseRecentSearches(null)).toEqual([]);
    expect(parseRecentSearches("not json")).toEqual([]);
    expect(parseRecentSearches("{}")).toEqual([]);
    expect(
      parseRecentSearches(
        JSON.stringify([
          { query: "Dune", type: "movie" },
          { query: "", type: "movie" },
          { query: "Bad", type: "book" },
          { query: "Severance", type: "tv" },
        ]),
      ),
    ).toEqual([
      { query: "Dune", type: "movie" },
      { query: "Severance", type: "tv" },
    ]);
    const list = [{ query: "Dune", type: "movie" }];
    expect(parseRecentSearches(serializeRecentSearches(list))).toEqual(list);
  });
});
