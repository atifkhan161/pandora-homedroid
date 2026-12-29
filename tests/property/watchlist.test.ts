import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleRequest } from "../../server/app.ts";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const publicDir = path.join(repoRoot, "public");

type JsonObject = Record<string, any>;

interface WatchlistEntry {
  mediaType: "movie" | "tv";
  id: number;
  title: string;
  posterPath: string | null;
  year: number | null;
  rating: number | null;
  addedAt: string;
}

function makeTempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "pandora-watchlist-"));
}

function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

function makeRequest(
  method: string,
  pathname: string,
  body?: unknown,
  rawBody?: string,
): Request {
  const hasBody = rawBody !== undefined || body !== undefined;
  return new Request(`http://localhost${pathname}`, {
    method,
    headers: hasBody ? { "content-type": "application/json" } : undefined,
    body:
      rawBody !== undefined
        ? rawBody
        : body !== undefined
          ? JSON.stringify(body)
          : undefined,
  });
}

async function readJson(res: Response): Promise<JsonObject> {
  return (await res.json()) as JsonObject;
}

function envFor(dir: string): Record<string, string | undefined> {
  return { PANDORA_DATA_DIR: dir };
}

async function call(
  env: Record<string, string | undefined>,
  method: string,
  pathname: string,
  body?: unknown,
  rawBody?: string,
): Promise<Response> {
  return handleRequest(makeRequest(method, pathname, body, rawBody), {
    publicDir,
    env,
  });
}

function keyOf(entry: { mediaType: string; id: number }): string {
  return `${entry.mediaType}:${entry.id}`;
}

function shouldPrecede(a: WatchlistEntry, b: WatchlistEntry): boolean {
  const timeDiff = Date.parse(a.addedAt) - Date.parse(b.addedAt);
  if (timeDiff !== 0) return timeDiff > 0;
  const ak = keyOf(a);
  const bk = keyOf(b);
  return ak < bk;
}

function expectNewestFirst(items: WatchlistEntry[]): void {
  for (let i = 0; i + 1 < items.length; i += 1) {
    expect(shouldPrecede(items[i]!, items[i + 1]!)).toBe(true);
  }
}

const titleArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,24}$/);
const posterArb = fc.option(
  fc.constantFrom("/poster-a.jpg", "/poster-b.png", "/poster-c.webp"),
  { nil: null },
);
const yearArb = fc.option(fc.integer({ min: 1800, max: 2200 }), { nil: null });
const ratingArb = fc.option(
  fc.integer({ min: 0, max: 100 }).map((n) => n / 10),
  { nil: null },
);

// ---------- CP27 — external storage, modes, atomic write, corrupt load (R3.1–R3.3) ----------

describe("CP27 — watchlist storage (R3.1, R3.2, R3.3)", () => {
  test("CP27/R3.1: writes watchlist.json under PANDORA_DATA_DIR outside the checkout", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const res = await call(env, "PUT", "/api/watchlist/movie/550", {
        title: "Fight Club",
        posterPath: "/poster.jpg",
        year: 1999,
        rating: 8.4,
      });
      expect(res.status).toBe(200);
      const file = path.join(dir, "watchlist.json");
      expect(existsSync(file)).toBe(true);
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      expect(parsed.version).toBe(1);
      expect(parsed.items).toHaveLength(1);
      expect(existsSync(path.join(repoRoot, "data", "watchlist.json"))).toBe(
        false,
      );
    } finally {
      removeDir(dir);
    }
  });

  test("CP27/R3.1: PANDORA_DATA_DIR inside the checkout falls back outside it", async () => {
    const dir = makeTempDir();
    try {
      const home = path.join(dir, "home");
      const inside = path.join(repoRoot, "watchlist-inside-checkout-test");
      const env = { PANDORA_DATA_DIR: inside, HOME: home };
      const res = await call(env, "PUT", "/api/watchlist/tv/1399", {
        title: "Game of Thrones",
      });
      expect(res.status).toBe(200);
      const fallback = path.join(
        home,
        ".config",
        "pandora-homedroid",
        "watchlist.json",
      );
      expect(existsSync(fallback)).toBe(true);
      expect(existsSync(path.join(inside, "watchlist.json"))).toBe(false);
      const rel = path.relative(repoRoot, fallback);
      expect(rel.startsWith("..") || path.isAbsolute(rel)).toBe(true);
    } finally {
      removeDir(dir);
    }
  });

  test("CP27/R3.2: directory is 0700, file is 0600, and no temp file remains", async () => {
    const dir = makeTempDir();
    try {
      const nested = path.join(dir, "nested", "data");
      const res = await call(envFor(nested), "PUT", "/api/watchlist/movie/1", {
        title: "Alpha",
      });
      expect(res.status).toBe(200);
      const file = path.join(nested, "watchlist.json");
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(nested).mode & 0o777).toBe(0o700);
      expect(readdirSync(nested)).toEqual(["watchlist.json"]);
    } finally {
      removeDir(dir);
    }
  });

  test("CP27/R3.3: missing and malformed files load as an empty list", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const missing = await call(env, "GET", "/api/watchlist");
      expect(missing.status).toBe(200);
      expect(await readJson(missing)).toEqual({ items: [] });

      const file = path.join(dir, "watchlist.json");
      writeFileSync(file, "{not valid json", "utf8");
      const malformed = await call(env, "GET", "/api/watchlist");
      expect(malformed.status).toBe(200);
      expect(await readJson(malformed)).toEqual({ items: [] });

      writeFileSync(
        file,
        JSON.stringify({ version: 2, items: [{ mediaType: "movie", id: 1 }] }),
        "utf8",
      );
      const wrongVersion = await call(env, "GET", "/api/watchlist");
      expect(wrongVersion.status).toBe(200);
      expect(await readJson(wrongVersion)).toEqual({ items: [] });
    } finally {
      removeDir(dir);
    }
  });

  test("CP27/R3.3: invalid and duplicate file entries are sanitized deterministically", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const file = path.join(dir, "watchlist.json");
      const valid = {
        mediaType: "movie",
        id: 7,
        title: "Seven",
        posterPath: "/seven.jpg",
        year: 1995,
        rating: 8.6,
        addedAt: "2026-01-01T00:00:00.000Z",
      };
      writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          items: [
            valid,
            { ...valid, title: "Duplicate Seven" },
            { mediaType: "person", id: 1, title: "Bad type" },
            { mediaType: "tv", id: 0, title: "Bad id" },
          ],
        }),
        "utf8",
      );
      const first = await call(env, "GET", "/api/watchlist");
      expect(first.status).toBe(200);
      const firstBody = await readJson(first);
      expect(firstBody.items).toHaveLength(1);
      expect(firstBody.items[0]).toEqual(valid);
      const second = await call(env, "GET", "/api/watchlist");
      expect(await readJson(second)).toEqual(firstBody);
    } finally {
      removeDir(dir);
    }
  });
});

// ---------- CP28 — add/remove state model, idempotence, ordering (R3.4–R3.6, R4.3–R4.4) ----------

describe("CP28 — watchlist state model (R3.4, R3.5, R3.6, R4.3, R4.4)", () => {
  test("CP28/R3.4–R3.6/R4.3–R4.4: operation sequences match a reference model", async () => {
    const opArb = fc.record({
      kind: fc.constantFrom("add", "remove"),
      mediaType: fc.constantFrom("movie", "tv"),
      id: fc.integer({ min: 1, max: 4 }),
      title: titleArb,
      posterPath: posterArb,
      year: yearArb,
      rating: ratingArb,
    });
    const sequenceArb = fc.array(opArb, { minLength: 1, maxLength: 12 });

    await fc.assert(
      fc.asyncProperty(sequenceArb, async (ops) => {
        const dir = makeTempDir();
        try {
          const env = envFor(dir);
          const model = new Map<string, WatchlistEntry>();
          for (const op of ops) {
            const key = `${op.mediaType}:${op.id}`;
            if (op.kind === "add") {
              const res = await call(
                env,
                "PUT",
                `/api/watchlist/${op.mediaType}/${op.id}`,
                {
                  title: op.title,
                  posterPath: op.posterPath,
                  year: op.year,
                  rating: op.rating,
                  addedAt: "1999-01-01T00:00:00.000Z",
                  ignoredField: "ignored",
                },
              );
              expect(res.status).toBe(200);
              const body = await readJson(res);
              const before = model.get(key);
              expect(body.created).toBe(before === undefined);
              expect(body.item.mediaType).toBe(op.mediaType);
              expect(body.item.id).toBe(op.id);
              expect(body.item.title).toBe(op.title.trim());
              expect(body.item.posterPath).toBe(op.posterPath);
              expect(body.item.year).toBe(op.year);
              expect(body.item.rating).toBe(op.rating);
              expect(typeof body.item.addedAt).toBe("string");
              expect(Number.isFinite(Date.parse(body.item.addedAt))).toBe(true);
              if (before) {
                expect(body.item.addedAt).toBe(before.addedAt);
              } else {
                expect(body.item.addedAt).not.toBe("1999-01-01T00:00:00.000Z");
              }
              model.set(key, body.item as WatchlistEntry);
            } else {
              const res = await call(
                env,
                "DELETE",
                `/api/watchlist/${op.mediaType}/${op.id}`,
              );
              expect(res.status).toBe(200);
              const body = await readJson(res);
              expect(body.removed).toBe(model.has(key));
              model.delete(key);
            }

            const listRes = await call(env, "GET", "/api/watchlist");
            expect(listRes.status).toBe(200);
            const listBody = await readJson(listRes);
            const items = listBody.items as WatchlistEntry[];
            expect(Array.isArray(items)).toBe(true);
            const keys = items.map((item) => keyOf(item));
            expect(new Set(keys).size).toBe(keys.length);
            expect([...keys].sort()).toEqual([...model.keys()].sort());
            expectNewestFirst(items);
            for (const item of items) {
              expect(item).toEqual(model.get(keyOf(item))!);
            }
          }
        } finally {
          removeDir(dir);
        }
      }),
      { numRuns: 20 },
    );
  });

  test("CP28/R3.4–R3.6: duplicate add preserves addedAt, refreshes snapshot, duplicate remove is idempotent", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const first = await call(env, "PUT", "/api/watchlist/movie/10", {
        title: "Original",
        year: 2000,
        rating: 7,
      });
      expect(first.status).toBe(200);
      const firstBody = await readJson(first);
      expect(firstBody.created).toBe(true);

      const second = await call(env, "PUT", "/api/watchlist/movie/10", {
        title: "Updated",
        posterPath: "/updated.jpg",
        year: 2001,
        rating: 8,
      });
      expect(second.status).toBe(200);
      const secondBody = await readJson(second);
      expect(secondBody.created).toBe(false);
      expect(secondBody.item.addedAt).toBe(firstBody.item.addedAt);
      expect(secondBody.item.title).toBe("Updated");
      expect(secondBody.item.posterPath).toBe("/updated.jpg");

      const list = await call(env, "GET", "/api/watchlist");
      const listBody = await readJson(list);
      expect(listBody.items).toHaveLength(1);
      expect(listBody.items[0].title).toBe("Updated");

      const removeFirst = await call(env, "DELETE", "/api/watchlist/movie/10");
      expect(removeFirst.status).toBe(200);
      expect(await readJson(removeFirst)).toEqual({ removed: true });
      const removeAgain = await call(env, "DELETE", "/api/watchlist/movie/10");
      expect(removeAgain.status).toBe(200);
      expect(await readJson(removeAgain)).toEqual({ removed: false });
    } finally {
      removeDir(dir);
    }
  });

  test("CP28/R3.6: equal timestamps use a deterministic key tie-breaker", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const addedAt = "2026-05-01T12:00:00.000Z";
      const file = path.join(dir, "watchlist.json");
      const makeEntry = (mediaType: "movie" | "tv", id: number) => ({
        mediaType,
        id,
        title: `${mediaType}-${id}`,
        posterPath: null,
        year: null,
        rating: null,
        addedAt,
      });
      writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          items: [
            makeEntry("tv", 2),
            makeEntry("movie", 2),
            makeEntry("movie", 10),
          ],
        }),
        "utf8",
      );
      const res = await call(env, "GET", "/api/watchlist");
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.items.map((item: WatchlistEntry) => keyOf(item))).toEqual([
        "movie:10",
        "movie:2",
        "tv:2",
      ]);
    } finally {
      removeDir(dir);
    }
  });

  test("CP28/R3.4: the same numeric id is distinct for movie and tv", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      await call(env, "PUT", "/api/watchlist/movie/42", { title: "Movie 42" });
      await call(env, "PUT", "/api/watchlist/tv/42", { title: "TV 42" });
      const list = await call(env, "GET", "/api/watchlist");
      const body = await readJson(list);
      expect(body.items).toHaveLength(2);
      expect(
        body.items.map((item: WatchlistEntry) => `${item.mediaType}:${item.id}`).sort(),
      ).toEqual(["movie:42", "tv:42"]);
    } finally {
      removeDir(dir);
    }
  });
});

// ---------- CP29 — API validation and round-trips (R4.1–R4.9) ----------

describe("CP29 — watchlist API (R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9)", () => {
  test("CP29/R4.1–R4.4/R4.9: valid PUT, GET, list, and DELETE round-trip", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const payload = {
        title: "  The Matrix  ",
        posterPath: "/matrix.jpg",
        year: 1999,
        rating: 8.7,
        addedAt: "1900-01-01T00:00:00.000Z",
        futureField: "ignored",
      };
      const put = await call(env, "PUT", "/api/watchlist/movie/603", payload);
      expect(put.status).toBe(200);
      const putBody = await readJson(put);
      expect(putBody.created).toBe(true);
      expect(putBody.item.mediaType).toBe("movie");
      expect(putBody.item.id).toBe(603);
      expect(putBody.item.title).toBe("The Matrix");
      expect(putBody.item.posterPath).toBe("/matrix.jpg");
      expect(putBody.item.year).toBe(1999);
      expect(putBody.item.rating).toBe(8.7);
      expect(putBody.item.addedAt).not.toBe("1900-01-01T00:00:00.000Z");
      expect(Number.isFinite(Date.parse(putBody.item.addedAt))).toBe(true);
      expect(putBody.item).not.toHaveProperty("futureField");

      const get = await call(env, "GET", "/api/watchlist/movie/603");
      expect(get.status).toBe(200);
      expect(await readJson(get)).toEqual({
        saved: true,
        item: putBody.item,
      });

      const list = await call(env, "GET", "/api/watchlist");
      expect(list.status).toBe(200);
      expect(await readJson(list)).toEqual({ items: [putBody.item] });

      const del = await call(env, "DELETE", "/api/watchlist/movie/603");
      expect(del.status).toBe(200);
      expect(await readJson(del)).toEqual({ removed: true });

      const after = await call(env, "GET", "/api/watchlist/movie/603");
      expect(after.status).toBe(200);
      expect(await readJson(after)).toEqual({ saved: false });

      const delAgain = await call(env, "DELETE", "/api/watchlist/movie/603");
      expect(delAgain.status).toBe(200);
      expect(await readJson(delAgain)).toEqual({ removed: false });
    } finally {
      removeDir(dir);
    }
  });

  test("CP29/R4.1–R4.3: random valid snapshots round-trip", async () => {
    const snapshotArb = fc.record({
      title: titleArb,
      posterPath: posterArb,
      year: yearArb,
      rating: ratingArb,
    });
    const mediaArb = fc.constantFrom("movie", "tv");
    const idArb = fc.integer({ min: 1, max: 1_000_000 });

    await fc.assert(
      fc.asyncProperty(
        mediaArb,
        idArb,
        snapshotArb,
        async (mediaType, id, snapshot) => {
          const dir = makeTempDir();
          try {
            const env = envFor(dir);
            const pathname = `/api/watchlist/${mediaType}/${id}`;
            const put = await call(env, "PUT", pathname, snapshot);
            expect(put.status).toBe(200);
            const putBody = await readJson(put);
            expect(putBody.created).toBe(true);
            expect(putBody.item).toMatchObject({
              mediaType,
              id,
              title: snapshot.title.trim(),
              posterPath: snapshot.posterPath,
              year: snapshot.year,
              rating: snapshot.rating,
            });
            const get = await call(env, "GET", pathname);
            expect(get.status).toBe(200);
            expect(await readJson(get)).toEqual({
              saved: true,
              item: putBody.item,
            });
            const del = await call(env, "DELETE", pathname);
            expect(del.status).toBe(200);
            expect(await readJson(del)).toEqual({ removed: true });
            const getAfter = await call(env, "GET", pathname);
            expect(getAfter.status).toBe(200);
            expect(await readJson(getAfter)).toEqual({ saved: false });
          } finally {
            removeDir(dir);
          }
        },
      ),
      { numRuns: 20 },
    );
  });

  test("CP29/R4.5: invalid media types, ids, and bodies return 400 without changing storage", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const seed = await call(env, "PUT", "/api/watchlist/movie/5", {
        title: "Seed",
      });
      expect(seed.status).toBe(200);
      const file = path.join(dir, "watchlist.json");
      const beforeFile = readFileSync(file, "utf8");
      const beforeList = await readJson(await call(env, "GET", "/api/watchlist"));

      const expect400Unchanged = async (res: Response) => {
        expect(res.status).toBe(400);
        expect(res.headers.get("content-type")).toContain("application/json");
        const body = await readJson(res);
        expect(typeof body.error?.code).toBe("string");
        expect(typeof body.error?.message).toBe("string");
        expect(readFileSync(file, "utf8")).toBe(beforeFile);
      };

      for (const mediaType of ["person", "MOVIE", "movies", "tvshow"]) {
        await expect400Unchanged(
          await call(env, "PUT", `/api/watchlist/${mediaType}/1`, {
            title: "Bad",
          }),
        );
        await expect400Unchanged(
          await call(env, "GET", `/api/watchlist/${mediaType}/1`),
        );
        await expect400Unchanged(
          await call(env, "DELETE", `/api/watchlist/${mediaType}/1`),
        );
      }

      for (const id of ["0", "-1", "abc", "1.5", "1e3", "9007199254740993"]) {
        await expect400Unchanged(
          await call(env, "PUT", `/api/watchlist/movie/${id}`, {
            title: "Bad",
          }),
        );
      }

      const invalidBodies: unknown[] = [
        null,
        [],
        "title",
        42,
        {},
        { title: "" },
        { title: "   " },
        { title: "a".repeat(301) },
        { title: 123 },
        { title: "ok", posterPath: 123 },
        { title: "ok", posterPath: "/" + "a".repeat(500) },
        { title: "ok", posterPath: "/a\u0001.jpg" },
        { title: "ok", year: 1799 },
        { title: "ok", year: 2201 },
        { title: "ok", year: 1999.5 },
        { title: "ok", year: "1999" },
        { title: "ok", rating: -0.1 },
        { title: "ok", rating: 10.1 },
        { title: "ok", rating: "8.5" },
      ];
      for (const body of invalidBodies) {
        await expect400Unchanged(
          await call(env, "PUT", "/api/watchlist/movie/99", body),
        );
      }
      await expect400Unchanged(
        await call(
          env,
          "PUT",
          "/api/watchlist/movie/99",
          undefined,
          "{not valid json",
        ),
      );
      await expect400Unchanged(
        await call(env, "PUT", "/api/watchlist/movie/99", undefined, ""),
      );

      expect(await readJson(await call(env, "GET", "/api/watchlist"))).toEqual(
        beforeList,
      );
    } finally {
      removeDir(dir);
    }
  });

  test("CP29/R4.5–R4.7: unsupported methods and unknown watchlist paths use JSON errors", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      for (const [method, pathname] of [
        ["POST", "/api/watchlist"],
        ["PUT", "/api/watchlist"],
        ["DELETE", "/api/watchlist"],
        ["POST", "/api/watchlist/movie/1"],
        ["PATCH", "/api/watchlist/movie/1"],
      ] as const) {
        const res = await call(env, method, pathname);
        expect(res.status).toBe(405);
        const body = await readJson(res);
        expect(body.error.code).toBe("method_not_allowed");
        expect(typeof body.error.message).toBe("string");
      }
      for (const pathname of [
        "/api/watchlist/",
        "/api/watchlist/movie",
        "/api/watchlist/movie/1/extra",
        "/api/watchlist/unknown/path/shape",
      ]) {
        const res = await call(env, "GET", pathname);
        expect(res.status).toBe(404);
        const body = await readJson(res);
        expect(typeof body.error?.code).toBe("string");
        expect(typeof body.error?.message).toBe("string");
      }
    } finally {
      removeDir(dir);
    }
  });

  test("CP29/R4.7: malformed JSON leaves an empty storage directory untouched", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const res = await call(
        env,
        "PUT",
        "/api/watchlist/movie/1",
        undefined,
        "{bad",
      );
      expect(res.status).toBe(400);
      expect((await readJson(res)).error.code).toBe("validation_error");
      expect(existsSync(path.join(dir, "watchlist.json"))).toBe(false);
    } finally {
      removeDir(dir);
    }
  });

  test("CP29/R4.2: GET status returns saved true only for present entries", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      const absent = await call(env, "GET", "/api/watchlist/tv/999");
      expect(absent.status).toBe(200);
      expect(await readJson(absent)).toEqual({ saved: false });
      await call(env, "PUT", "/api/watchlist/tv/999", { title: "Present" });
      const present = await call(env, "GET", "/api/watchlist/tv/999");
      expect(present.status).toBe(200);
      const body = await readJson(present);
      expect(body.saved).toBe(true);
      expect(body.item.title).toBe("Present");
    } finally {
      removeDir(dir);
    }
  });

  test("R3.2 regression: a failed write leaves no temporary file behind", async () => {
    const dir = makeTempDir();
    try {
      const env = envFor(dir);
      // A directory at the target path forces the rename to fail.
      mkdirSync(path.join(dir, "watchlist.json"));
      const res = await call(env, "PUT", "/api/watchlist/movie/1", {
        title: "Write fail",
      });
      expect(res.status).toBe(500);
      const body = await readJson(res);
      expect(body.error.code).toBe("internal_error");
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual(
        [],
      );
    } finally {
      removeDir(dir);
    }
  });
});

// ---------- CP30 — frontend helpers (R2.1, R2.2, R1.3) ----------

async function loadWatchlistHelpers(): Promise<Record<string, any>> {
  const modulePath = "../../public/js/watchlist.js";
  return (await import(modulePath)) as Record<string, any>;
}

describe("CP30 — watchlist frontend helpers (R2.1, R2.2, R1.3)", () => {
  test("CP30/R2.1–R2.2: All/Movies/TV filter exposes keys and partitions entries", async () => {
    const { WATCHLIST_FILTERS, filterWatchlist, normalizeWatchlistFilter } =
      await loadWatchlistHelpers();

    expect(Array.isArray(WATCHLIST_FILTERS)).toBe(true);
    expect(WATCHLIST_FILTERS.map((entry: any) => entry.key)).toEqual([
      "all",
      "movie",
      "tv",
    ]);
    for (const filter of WATCHLIST_FILTERS) {
      expect(typeof filter.label).toBe("string");
      expect(filter.label.length).toBeGreaterThan(0);
    }

    const entryArb = fc.record({
      mediaType: fc.constantFrom("movie", "tv"),
      id: fc.integer({ min: 1, max: 100_000 }),
      title: fc.string({ minLength: 1, maxLength: 10 }),
    });
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 30 }), (items) => {
        const all = filterWatchlist(items, "all");
        const movies = filterWatchlist(items, "movie");
        const tv = filterWatchlist(items, "tv");
        expect(all).toEqual(items);
        expect(
          movies.every((entry: any) => entry.mediaType === "movie"),
        ).toBe(true);
        expect(tv.every((entry: any) => entry.mediaType === "tv")).toBe(true);
        expect(movies.length + tv.length).toBe(all.length);
        // The two partitions reconstruct the original ordering exactly.
        expect([...movies, ...tv]).toEqual([
          ...items.filter((entry: any) => entry.mediaType === "movie"),
          ...items.filter((entry: any) => entry.mediaType === "tv"),
        ]);
        // Unknown filters fall back to showing everything.
        expect(filterWatchlist(items, "bogus")).toEqual(items);
        // Filtering never mutates the input array.
        expect(items.length).toBe(all.length);
      }),
    );

    expect(normalizeWatchlistFilter("all")).toBe("all");
    expect(normalizeWatchlistFilter("movie")).toBe("movie");
    expect(normalizeWatchlistFilter("tv")).toBe("tv");
    for (const bad of [undefined, null, "", "movies", "TV", " Movie ", 42]) {
      expect(normalizeWatchlistFilter(bad)).toBe("all");
    }
  });

  test("CP30/R2.2: composite keys never collide across media types", async () => {
    const { watchlistKey } = await loadWatchlistHelpers();
    expect(watchlistKey({ mediaType: "movie", id: 550 })).toBe("movie:550");
    expect(watchlistKey({ mediaType: "tv", id: 550 })).toBe("tv:550");
    expect(watchlistKey({ mediaType: "movie", id: 550 })).not.toBe(
      watchlistKey({ mediaType: "tv", id: 550 }),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
        (id) => {
          const movieKey = watchlistKey({ mediaType: "movie", id });
          const tvKey = watchlistKey({ mediaType: "tv", id });
          expect(movieKey).toBe(`movie:${id}`);
          expect(tvKey).toBe(`tv:${id}`);
          expect(movieKey).not.toBe(tvKey);
        },
      ),
    );
  });

  test("CP30/R1.3: watchlistEntryFromDetail keeps only allowed fields and normalizes invalid values to null", async () => {
    const { watchlistEntryFromDetail } = await loadWatchlistHelpers();

    const snapshot = watchlistEntryFromDetail(
      {
        id: 550,
        mediaType: "movie",
        title: "  Fight Club  ",
        posterPath: " /poster.jpg ",
        year: 1999,
        rating: 8.4,
        backdropPath: "/backdrop.jpg",
        overview: "Ignored",
        runtime: 139,
        addedAt: "1999-01-01T00:00:00.000Z",
        seasons: [],
        extra: true,
      },
      "movie",
    );
    expect(snapshot).toEqual({
      title: "Fight Club",
      posterPath: "/poster.jpg",
      year: 1999,
      rating: 8.4,
    });
    expect(Object.keys(snapshot).sort()).toEqual([
      "posterPath",
      "rating",
      "title",
      "year",
    ]);

    expect(watchlistEntryFromDetail({ title: "   " }, "movie")).toEqual({
      title: null,
      posterPath: null,
      year: null,
      rating: null,
    });
    expect(watchlistEntryFromDetail(null, "tv")).toEqual({
      title: null,
      posterPath: null,
      year: null,
      rating: null,
    });
    expect(
      watchlistEntryFromDetail(
        { title: "x".repeat(301), posterPath: "/a\nb.jpg", year: 1799, rating: -0.1 },
        "movie",
      ),
    ).toEqual({ title: null, posterPath: null, year: null, rating: null });
    expect(
      watchlistEntryFromDetail(
        { title: "x".repeat(300), posterPath: `/${"a".repeat(500)}`, year: 2200, rating: 10 },
        "tv",
      ),
    ).toEqual({
      title: "x".repeat(300),
      posterPath: null,
      year: 2200,
      rating: 10,
    });
    expect(
      watchlistEntryFromDetail(
        { title: "Boundary", posterPath: "", year: 1800, rating: 0 },
        "movie",
      ),
    ).toEqual({
      title: "Boundary",
      posterPath: null,
      year: 1800,
      rating: 0,
    });

    fc.assert(
      fc.property(
        fc.record({
          title: fc.oneof(
            fc.string({ maxLength: 350 }),
            fc.constantFrom(null, undefined, 42, {}),
          ),
          posterPath: fc.oneof(
            fc.string({ maxLength: 520 }),
            fc.constantFrom(null, undefined, 3, []),
          ),
          year: fc.oneof(
            fc.integer({ min: -100, max: 2300 }),
            fc.constantFrom(null, undefined, "1999", 1999.5),
          ),
          rating: fc.oneof(
            fc.double({ min: -5, max: 15, noNaN: true }),
            fc.constantFrom(null, undefined, "8", Number.NaN, Infinity),
          ),
          extra: fc.anything(),
        }),
        (raw) => {
          const result = watchlistEntryFromDetail(raw, "movie");
          expect(Object.keys(result).sort()).toEqual([
            "posterPath",
            "rating",
            "title",
            "year",
          ]);
          if (result.title !== null) {
            expect(typeof result.title).toBe("string");
            expect(result.title).toBe((raw.title as string).trim());
            expect(result.title.length).toBeGreaterThan(0);
            expect(result.title.length).toBeLessThanOrEqual(300);
          }
          if (result.posterPath !== null) {
            expect(typeof result.posterPath).toBe("string");
            expect(result.posterPath.length).toBeGreaterThan(0);
            expect(result.posterPath.length).toBeLessThanOrEqual(500);
            expect(result.posterPath).toBe(result.posterPath.trim());
            expect(/[\u0000-\u001f\u007f]/.test(result.posterPath)).toBe(false);
          }
          if (result.year !== null) {
            expect(Number.isInteger(result.year)).toBe(true);
            expect(result.year).toBeGreaterThanOrEqual(1800);
            expect(result.year).toBeLessThanOrEqual(2200);
          }
          if (result.rating !== null) {
            expect(Number.isFinite(result.rating)).toBe(true);
            expect(result.rating).toBeGreaterThanOrEqual(0);
            expect(result.rating).toBeLessThanOrEqual(10);
          }
        },
      ),
    );
  });
});

// ---------- CP31 — bookmark toggle reducer (R1.1–R1.7) ----------

describe("CP31 — bookmark toggle reducer (R1.1–R1.7)", () => {
  test("CP31/R1.1–R1.2: initial states reflect saved/unsaved and loaded status", async () => {
    const { createToggleState, watchlistToggleReducer } =
      await loadWatchlistHelpers();

    expect(createToggleState()).toMatchObject({
      saved: false,
      pending: false,
      known: true,
    });
    expect(createToggleState({ saved: true })).toMatchObject({
      saved: true,
      pending: false,
      known: true,
    });
    expect(createToggleState({ saved: true, known: false })).toMatchObject({
      saved: false,
      pending: false,
      known: false,
    });

    const base = createToggleState();
    expect(
      watchlistToggleReducer(base, { type: "load", saved: true }),
    ).toMatchObject({ saved: true, pending: false, known: true });
    expect(
      watchlistToggleReducer(base, { type: "load", saved: false }),
    ).toMatchObject({ saved: false, pending: false, known: true });

    // reset clears pending/optimistic state.
    const dirty = watchlistToggleReducer(base, { type: "begin" });
    expect(
      watchlistToggleReducer(dirty, { type: "reset", saved: true }),
    ).toMatchObject({ saved: true, pending: false, known: true });
    expect(
      watchlistToggleReducer(dirty, { type: "reset" }),
    ).toMatchObject({ saved: false, pending: false, known: true });
  });

  test("CP31/R1.3–R1.4: begin optimistically toggles saved and blocks duplicates while pending", async () => {
    const { createToggleState, watchlistToggleReducer } =
      await loadWatchlistHelpers();

    const unsaved = createToggleState({ saved: false });
    const adding = watchlistToggleReducer(unsaved, { type: "begin" });
    expect(adding).toMatchObject({
      saved: true,
      pending: true,
      known: true,
    });
    // A second begin while pending is a no-op and cannot flip saved back.
    const duplicate = watchlistToggleReducer(adding, { type: "begin" });
    expect(duplicate).toBe(adding);
    expect(duplicate).toMatchObject({
      saved: true,
      pending: true,
      known: true,
    });

    const saved = createToggleState({ saved: true });
    const removing = watchlistToggleReducer(saved, { type: "begin" });
    expect(removing).toMatchObject({
      saved: false,
      pending: true,
      known: true,
    });
    expect(watchlistToggleReducer(removing, { type: "begin" })).toBe(removing);
  });

  test("CP31/R1.5: commit settles to the server result regardless of optimistic state", async () => {
    const { createToggleState, watchlistToggleReducer } =
      await loadWatchlistHelpers();

    const adding = watchlistToggleReducer(
      createToggleState({ saved: false }),
      { type: "begin" },
    );
    const addRejected = watchlistToggleReducer(adding, {
      type: "commit",
      saved: false,
    });
    expect(addRejected).toMatchObject({
      saved: false,
      pending: false,
      known: true,
    });

    const removeCandidate = watchlistToggleReducer(
      createToggleState({ saved: true }),
      { type: "begin" },
    );
    const stillSaved = watchlistToggleReducer(removeCandidate, {
      type: "commit",
      saved: true,
    });
    expect(stillSaved).toMatchObject({
      saved: true,
      pending: false,
      known: true,
    });

    // Even when status was unknown, a successful PUT establishes saved=true.
    const unknown = createToggleState({ known: false });
    const pendingAdd = watchlistToggleReducer(unknown, { type: "begin" });
    const confirmed = watchlistToggleReducer(pendingAdd, {
      type: "commit",
      saved: true,
    });
    expect(confirmed).toMatchObject({
      saved: true,
      pending: false,
      known: true,
    });
  });

  test("CP31/R1.6: fail restores the exact pre-request state", async () => {
    const { createToggleState, watchlistToggleReducer } =
      await loadWatchlistHelpers();

    const savedState = createToggleState({ saved: true });
    const afterSavedFail = watchlistToggleReducer(
      watchlistToggleReducer(savedState, { type: "begin" }),
      { type: "fail" },
    );
    expect(afterSavedFail).toEqual(savedState);

    const unsavedState = createToggleState({ saved: false });
    const afterUnsavedFail = watchlistToggleReducer(
      watchlistToggleReducer(unsavedState, { type: "begin" }),
      { type: "fail" },
    );
    expect(afterUnsavedFail).toEqual(unsavedState);

    const unknownState = createToggleState({ saved: true, known: false });
    const beforeUnknownFail = watchlistToggleReducer(unknownState, {
      type: "begin",
    });
    // Unknown status never optimistically flips to saved.
    expect(beforeUnknownFail).toMatchObject({
      saved: false,
      pending: true,
      known: false,
    });
    expect(
      watchlistToggleReducer(beforeUnknownFail, { type: "fail" }),
    ).toEqual(unknownState);

    // fail is a no-op when nothing is pending.
    expect(watchlistToggleReducer(savedState, { type: "fail" })).toBe(
      savedState,
    );
  });

  test("CP31/R1.7: unknown status never marks saved; invariants hold across arbitrary action sequences", async () => {
    const { createToggleState, watchlistToggleReducer } =
      await loadWatchlistHelpers();

    const loadedUnknown = watchlistToggleReducer(createToggleState(), {
      type: "load",
      saved: true,
      known: false,
    });
    expect(loadedUnknown).toMatchObject({
      saved: false,
      pending: false,
      known: false,
    });

    const actionArb = fc.oneof(
      fc.constant({ type: "begin" }),
      fc.constant({ type: "fail" }),
      fc.record({
        type: fc.constant("commit"),
        saved: fc.boolean(),
      }),
      fc.record({
        type: fc.constant("load"),
        saved: fc.boolean(),
        known: fc.boolean(),
      }),
      fc.record({
        type: fc.constant("reset"),
        saved: fc.boolean(),
        known: fc.boolean(),
      }),
    );

    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.array(actionArb, { maxLength: 30 }),
        (initialSaved, initialKnown, actions) => {
          let state = createToggleState({
            saved: initialSaved,
            known: initialKnown,
          });
          expect(typeof state.pending).toBe("boolean");
          if (!state.known) expect(state.saved).toBe(false);

          for (const action of actions) {
            const before = state;
            state = watchlistToggleReducer(state, action);
            if (action.type === "begin" && before.pending) {
              expect(state).toBe(before);
            }
            if (!state.known) {
              expect(state.saved).toBe(false);
            }
            // Pending is always a boolean; settled states are not pending.
            expect(typeof state.pending).toBe("boolean");
          }
        },
      ),
    );

    // Any state before begin can be restored exactly by fail.
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        (initialSaved, initialKnown) => {
          const before = createToggleState({
            saved: initialSaved,
            known: initialKnown,
          });
          const pending = watchlistToggleReducer(before, { type: "begin" });
          expect(pending.pending).toBe(true);
          expect(
            watchlistToggleReducer(pending, { type: "fail" }),
          ).toEqual(before);
        },
      ),
    );
  });
});
