import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  INSTALL_COOLDOWN_MS,
  classifyNavDirection,
  planTabTap,
  createBoundedCache,
  parseSearchParams,
  serializeSearchParams,
  resolveSheetDrag,
  reconcileTorrentKeys,
  isSettingsDirty,
  shouldShowInstallBanner,
  enqueueToastState,
  // @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/ux.js";
import {
  SETTINGS_FIELDS,
  buildSettingsPayload,
  // @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/pages/settings.js";

const PEER_PAGES = ["movies", "tv", "search", "torrents", "settings", "watchlist"] as const;
const DETAIL_PAGES = ["movie-detail", "tv-detail"] as const;
const ALL_PAGES = [...PEER_PAGES, ...DETAIL_PAGES, "not-found"] as const;

describe("CP34 — navigation transition direction classifier (R2.1, R2.2)", () => {
  test("CP34/R2.1: peer tab switches and same-section filter changes never push or pop", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PEER_PAGES),
        fc.constantFrom(...PEER_PAGES),
        (from, to) => {
          const direction = classifyNavDirection({
            from,
            to,
            historyAction: "push",
            replace: false,
          });
          expect(direction).not.toBe("push");
          expect(direction).not.toBe("pop");
          expect(["fade", "none"]).toContain(direction);
        },
      ),
    );
  });

  test("CP34/R2.2: list/search/watchlist to detail pushes, browser pop pops, replace is none", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PEER_PAGES),
        fc.constantFrom(...DETAIL_PAGES),
        (from, to) => {
          expect(
            classifyNavDirection({ from, to, historyAction: "push", replace: false }),
          ).toBe("push");
        },
      ),
    );

    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_PAGES),
        fc.constantFrom(...ALL_PAGES),
        (from, to) => {
          expect(
            classifyNavDirection({ from, to, historyAction: "pop", replace: false }),
          ).toBe("pop");
          expect(
            classifyNavDirection({ from, to, historyAction: "push", replace: true }),
          ).toBe("none");
        },
      ),
    );
  });
});

describe("CP35 — active-tab re-tap planner (R2.3, R2.4)", () => {
  test("CP35/R2.3-R2.4: handles inactive, scrolled, nested-at-top, and root-at-top deterministically", () => {
    const tabRoots = [
      { id: "movies", root: "/movies/trending-week", nested: "/movies/popular" },
      { id: "tv", root: "/tv/trending-week", nested: "/tv/top-rated" },
      { id: "search", root: "/search", nested: "/search?q=dune&type=movie" },
      { id: "torrents", root: "/torrents", nested: "/torrents" },
      { id: "settings", root: "/settings", nested: "/settings" },
    ];

    fc.assert(
      fc.property(
        fc.constantFrom(...tabRoots),
        fc.constantFrom(...tabRoots),
        fc.integer({ min: 0, max: 5000 }),
        fc.boolean(),
        (clicked, active, scrollY, isNested) => {
          const currentPath = isNested ? active.nested : active.root;
          const result = planTabTap({
            tabId: clicked.id,
            activeTabId: active.id,
            currentPath,
            tabRootHref: clicked.root,
            scrollY,
          });
          if (clicked.id !== active.id) {
            expect(result).toBe("navigate");
          } else if (scrollY > 0) {
            expect(result).toBe("scroll-top");
          } else if (currentPath.split(/[?#]/)[0] !== clicked.root) {
            expect(result).toBe("navigate-root");
          } else {
            expect(result).toBe("noop");
          }
        },
      ),
    );
  });

  test("CP35/R2.4: tapping active Movies tab from /movie/550 at top returns navigate-root", () => {
    expect(
      planTabTap({
        tabId: "movies",
        activeTabId: "movies",
        currentPath: "/movie/550",
        tabRootHref: "/movies/trending-week",
        scrollY: 0,
      }),
    ).toBe("navigate-root");
  });
});

describe("CP36 — bounded LRU session browse cache (R2.5)", () => {
  test("CP36/R2.5: never exceeds maxEntries and evicts least-recently-used keys", () => {
    const opsArb = fc.array(
      fc.oneof(
        fc.record({
          op: fc.constant("set" as const),
          key: fc.constantFrom("a", "b", "c", "d", "e", "f"),
          val: fc.integer({ min: 0, max: 999 }),
        }),
        fc.record({
          op: fc.constant("get" as const),
          key: fc.constantFrom("a", "b", "c", "d", "e", "f"),
        }),
        fc.record({
          op: fc.constant("delete" as const),
          key: fc.constantFrom("a", "b", "c", "d", "e", "f"),
        }),
      ),
      { minLength: 1, maxLength: 60 },
    );

    fc.assert(
      fc.property(fc.integer({ min: 1, max: 4 }), opsArb, (maxEntries, ops) => {
        const cache = createBoundedCache(maxEntries);
        // Simple reference LRU backed by array order [oldest ... newest].
        const model = new Map<string, number>();
        for (const step of ops) {
          if (step.op === "set") {
            cache.set(step.key, step.val);
            if (model.has(step.key)) model.delete(step.key);
            model.set(step.key, step.val);
            while (model.size > maxEntries) {
              const oldest = model.keys().next().value;
              if (oldest !== undefined) model.delete(oldest);
            }
          } else if (step.op === "get") {
            const actual = cache.get(step.key);
            let expected: number | undefined;
            if (model.has(step.key)) {
              expected = model.get(step.key);
              model.delete(step.key);
              model.set(step.key, expected as number);
            }
            expect(actual).toBe(expected);
          } else {
            expect(cache.delete(step.key)).toBe(model.delete(step.key));
          }
          expect(cache.size).toBe(model.size);
          expect(cache.size).toBeLessThanOrEqual(maxEntries);
        }
        cache.clear();
        expect(cache.size).toBe(0);
      }),
    );
  });
});

describe("CP37 — Search URL param round-trip (R2.7)", () => {
  test("CP37/R2.7: valid { q, type } survives serialize -> parse unchanged", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 80 }),
        fc.constantFrom("movie", "tv"),
        (rawQ, type) => {
          const serialized = serializeSearchParams({ q: rawQ, type });
          const parsed = parseSearchParams(serialized);
          const trimmed = rawQ.trim();
          expect(parsed.q).toBe(trimmed);
          expect(parsed.type).toBe(trimmed ? type : "movie");
          if (!trimmed) {
            expect(serialized).toBe("");
          }
        },
      ),
    );
  });

  test("CP37/R2.7: unknown type coerces to movie and whitespace query becomes empty", () => {
    expect(parseSearchParams("?q=%20%20&type=anime")).toEqual({
      q: "",
      type: "movie",
    });
    expect(parseSearchParams("?q=Arrival&type=invalid")).toEqual({
      q: "Arrival",
      type: "movie",
    });
    expect(serializeSearchParams({ q: "   ", type: "tv" })).toBe("");
  });
});

describe("CP38 — bottom sheet drag physics (R3.2, R3.3)", () => {
  test("CP38/R3.2-R3.3: clamps upward drag, bounds backdrop opacity, dismisses on distance or flick", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -300, max: 900 }),
        fc.double({ min: -2, max: 3, noNaN: true }),
        fc.integer({ min: 240, max: 1000 }),
        fc.constantFrom("full", "half"),
        fc.boolean(),
        (dy, velocityY, height, startSnap, allowHalf) => {
          const state = resolveSheetDrag({
            dy,
            velocityY,
            startSnap,
            height,
            allowHalf,
          });
          expect(state.backdropOpacity).toBeGreaterThanOrEqual(0);
          expect(state.backdropOpacity).toBeLessThanOrEqual(1);
          expect(["drag", "close", "snap-half", "snap-full"]).toContain(
            state.outcome,
          );
          if (dy < 0 && startSnap === "full") {
            expect(state.translateY).toBeLessThanOrEqual(0);
            expect(Math.abs(state.translateY)).toBeLessThanOrEqual(Math.abs(dy));
          }
          if (dy >= 0) {
            expect(state.translateY).toBe(dy);
          }
        },
      ),
    );
  });

  test("CP38/R3.3: fast short downward flick closes sheet even below distance threshold", () => {
    const result = resolveSheetDrag({
      dy: 50,
      velocityY: 1.2,
      startSnap: "full",
      height: 700,
      allowHalf: false,
    });
    expect(result.outcome).toBe("close");
  });

  test("CP38/R3.3: small slow drag snaps back without closing", () => {
    const result = resolveSheetDrag({
      dy: 24,
      velocityY: 0.1,
      startSnap: "full",
      height: 700,
      allowHalf: false,
    });
    expect(result.outcome).toBe("snap-full");
  });
});

describe("CP39 — torrent list hash reconciliation (R4.1)", () => {
  test("CP39/R4.1: partitions added/updated/removed accurately with unique ordered hashes", () => {
    const hashArb = fc.constantFrom("h1", "h2", "h3", "h4", "h5", "h6", "h7");
    fc.assert(
      fc.property(
        fc.uniqueArray(hashArb, { maxLength: 7 }),
        fc.uniqueArray(hashArb, { maxLength: 7 }),
        (prevHashes, nextHashes) => {
          const nextRows = nextHashes.map((hash) => ({ hash, progress: 0.5 }));
          const diff = reconcileTorrentKeys(prevHashes, nextRows);
          expect(diff.order).toEqual(nextHashes);
          expect(new Set(diff.order).size).toBe(diff.order.length);

          const prevSet = new Set(prevHashes);
          const nextSet = new Set(nextHashes);
          expect(diff.added.sort()).toEqual(
            nextHashes.filter((h) => !prevSet.has(h)).sort(),
          );
          expect(diff.updated.sort()).toEqual(
            nextHashes.filter((h) => prevSet.has(h)).sort(),
          );
          expect(diff.removed.sort()).toEqual(
            prevHashes.filter((h) => !nextSet.has(h)).sort(),
          );
        },
      ),
    );
  });
});

describe("CP40 — Settings dirty-state detector (R5.3, R5.4)", () => {
  test("CP40/R5.3-R5.4: matches buildSettingsPayload non-emptiness for any form state", () => {
    const fieldValArb = fc.oneof(
      fc.constant(""),
      fc.constant("   "),
      fc.constant("http://127.0.0.1:8081"),
      fc.constant("not-a-url"),
      fc.string({ minLength: 1, maxLength: 20 }),
    );
    const formArb = fc.record({
      tmdbCredential: fieldValArb,
      qbtUrl: fieldValArb,
      qbtApiKey: fieldValArb,
      qbtUsername: fieldValArb,
      qbtPassword: fieldValArb,
    });
    const clearArb = fc.record({
      tmdbCredential: fc.boolean(),
      qbtUrl: fc.boolean(),
      qbtApiKey: fc.boolean(),
      qbtUsername: fc.boolean(),
      qbtPassword: fc.boolean(),
    });

    fc.assert(
      fc.property(formArb, clearArb, (form, clearFlags) => {
        const dirty = isSettingsDirty(form, clearFlags);
        const anyNonBlank = SETTINGS_FIELDS.some((field: string) => {
          const val = (form as Record<string, string>)[field];
          return typeof val === "string" && val.trim() !== "";
        });
        const anyClear = SETTINGS_FIELDS.some(
          (field: string) => (clearFlags as Record<string, boolean>)[field] === true,
        );
        expect(dirty).toBe(anyNonBlank || anyClear);
        const built = buildSettingsPayload(form, { clear: clearFlags });
        if (built.ok) {
          expect(dirty).toBe(Object.keys(built.payload).length > 0);
        }
      }),
    );
  });
});

describe("CP41 — install banner dismissal TTL (R6.1, R6.2)", () => {
  test("CP41/R6.1-R6.2: hides on standalone, detail routes, or active cooldown; shows after TTL", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 0, max: INSTALL_COOLDOWN_MS * 3 }),
        (isStandalone, isDetailRoute, elapsed) => {
          const dismissedAt = 1_000_000;
          const now = dismissedAt + elapsed;
          const show = shouldShowInstallBanner({
            isStandalone,
            isDetailRoute,
            dismissedAt,
            now,
            ttlMs: INSTALL_COOLDOWN_MS,
          });
          if (isStandalone || isDetailRoute) {
            expect(show).toBe(false);
          } else {
            expect(show).toBe(elapsed >= INSTALL_COOLDOWN_MS);
          }
        },
      ),
    );
  });

  test("CP41/R6.1: shows when never dismissed on non-detail browser tab", () => {
    expect(
      shouldShowInstallBanner({
        isStandalone: false,
        isDetailRoute: false,
        dismissedAt: null,
        now: 1_000_000,
      }),
    ).toBe(true);
  });
});

describe("CP42 — toast queue cap (R6.4)", () => {
  test("CP42/R6.4: never exceeds maxVisible and evicts oldest entries first", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.string({ minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 20 }),
        (maxVisible, messages) => {
          let queue: { id: number; message: string }[] = [];
          const evictedAll: { id: number; message: string }[] = [];
          messages.forEach((message, idx) => {
            const next = enqueueToastState(queue, { id: idx, message }, maxVisible);
            queue = next.queue;
            evictedAll.push(...next.evicted);
            expect(queue.length).toBeLessThanOrEqual(maxVisible);
          });
          const expectedIds = messages
            .map((_, idx) => idx)
            .slice(-maxVisible);
          expect(queue.map((t) => t.id)).toEqual(expectedIds);
          expect(evictedAll.length + queue.length).toBe(messages.length);
        },
      ),
    );
  });
});

describe("Native UX regression checks (R1.1, R2.8, R4.2, R5.1)", () => {
  test("R1.1 regression: app.js hides global header and marks detail route on movie/tv detail pages", async () => {
    const appSource = await Bun.file(
      new URL("../../public/js/app.js", import.meta.url),
    ).text();
    expect(appSource).toContain("shell.setHeaderHidden(isDetail)");
    expect(appSource).toContain("shell.setDetailRoute(isDetail)");
    expect(appSource).toContain("shell.setBack(");
    expect(appSource).not.toContain("shell.setBack(isDetail)");
  });

  test("R2.8 regression: clearing Search produces empty URL params and defaults type to movie", () => {
    const serialized = serializeSearchParams({ q: "", type: "tv" });
    expect(serialized).toBe("");
    expect(parseSearchParams(serialized)).toEqual({ q: "", type: "movie" });
  });

  test("R4.2 regression: torrents.js retains loaded rows and renders stale banner on background poll error", async () => {
    const torrentsSource = await Bun.file(
      new URL("../../public/js/pages/torrents.js", import.meta.url),
    ).text();
    expect(torrentsSource).toContain("torrents-stale-banner");
    expect(torrentsSource).toContain("showing last update.");
    expect(torrentsSource).toContain("if (!(hasLoaded && torrents.length > 0))");
  });

  test("R5.1 regression: watchlist.js removes optimistically and offers an Undo action toast", async () => {
    const watchlistSource = await Bun.file(
      new URL("../../public/js/pages/watchlist.js", import.meta.url),
    ).text();
    expect(watchlistSource).toContain('actionLabel: "Undo"');
    expect(watchlistSource).toContain("undoRemove");
    expect(watchlistSource).toContain("restoreEntry(entry, originalIndex)");
  });
});
