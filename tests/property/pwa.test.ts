import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const PUBLIC_DIR = join(ROOT, "public");

function listFiles(dir: string, filter: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listFiles(full, filter));
    } else if (filter(full)) {
      out.push(full);
    }
  }
  return out;
}

function swSource(): string {
  return readFileSync(join(PUBLIC_DIR, "sw.js"), "utf8");
}

function precacheEntries(): string[] {
  const source = swSource();
  const match = source.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  if (!match) return [];
  const body = match?.[1] ?? "";
  return [...body.matchAll(/"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((value): value is string => typeof value === "string");
}

function serviceWorkerVersion(): number | null {
  const match = swSource().match(/const VERSION = "pandora-v(\d+)";/);
  return match ? Number(match[1]) : null;
}

function isNetworkOnlyPathImpl(): ((pathname: string) => boolean) | null {
  const match = swSource().match(
    /function isNetworkOnlyPath\(pathname\) \{[\s\S]*?\n\}/,
  );
  if (!match) return null;
  try {
    return new Function(`return (${match[0]})`)() as (
      pathname: string,
    ) => boolean;
  } catch {
    return null;
  }
}

describe("PWA service worker precache coverage", () => {
  test("APP_SHELL lists every public/js module and required shell asset", () => {
    const entries = new Set(precacheEntries());
    const jsModules = listFiles(join(PUBLIC_DIR, "js"), (p) => p.endsWith(".js"))
      .map((p) => `/${relative(PUBLIC_DIR, p).replace(/\\/g, "/")}`)
      .sort();
    expect(jsModules.filter((path) => !entries.has(path))).toEqual([]);

    const required = [
      "/",
      "/offline.html",
      "/manifest.webmanifest",
      "/css/app.css",
      "/vendor/basecoat/basecoat.css",
      "/vendor/basecoat/all.min.js",
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/icons/icon-maskable-512.png",
      "/icons/apple-touch-icon.png",
    ];
    expect(required.filter((path) => !entries.has(path))).toEqual([]);

    // Every precache entry must exist under public/ (the root maps to index.html).
    const missingFiles = [...entries].filter((path) => {
      if (path === "/") return !existsSync(join(PUBLIC_DIR, "index.html"));
      return !existsSync(join(PUBLIC_DIR, path.slice(1)));
    });
    expect(missingFiles).toEqual([]);
  });
});

describe("CP32 — watchlist service worker policy (R5.4, R5.5)", () => {
  test("CP32/R5.5: APP_SHELL includes the watchlist modules and VERSION is bumped", () => {
    const entries = new Set(precacheEntries());
    expect(entries.has("/js/watchlist.js")).toBe(true);
    expect(entries.has("/js/pages/watchlist.js")).toBe(true);
    const version = serviceWorkerVersion();
    expect(version).not.toBeNull();
    // Pre-existing baseline before the watchlist feature was pandora-v7.
    expect(version as number).toBeGreaterThan(7);
  });

  test("CP32/R5.4: /api/watchlist* is network-only and never cached", () => {
    const isNetworkOnlyPath = isNetworkOnlyPathImpl();
    expect(typeof isNetworkOnlyPath).toBe("function");
    const check = isNetworkOnlyPath as (pathname: string) => boolean;

    for (const pathname of [
      "/api/watchlist",
      "/api/watchlist/",
      "/api/watchlist/movie/550",
      "/api/watchlist/tv/1399",
    ]) {
      expect(check(pathname)).toBe(true);
    }
    // Unrelated API paths must not be swept into network-only.
    expect(check("/api/tmdb/movie/550")).toBe(false);
    expect(check("/api/watchlist-other")).toBe(false);
    expect(check("/api/health")).toBe(false);
    // Existing network-only routes remain intact.
    expect(check("/api/settings")).toBe(true);
    expect(check("/api/qbt/torrents")).toBe(true);

    // The pathname must be classified before the TMDB cache branch.
    const source = swSource();
    const networkOnlyIndex = source.indexOf("isNetworkOnlyPath(url.pathname)");
    const tmdbCacheIndex = source.indexOf('url.pathname.startsWith("/api/tmdb/")');
    expect(networkOnlyIndex).toBeGreaterThan(-1);
    expect(tmdbCacheIndex).toBeGreaterThan(networkOnlyIndex);
  });
});

describe("CP42 — native UX polish service worker policy (R7.1)", () => {
  test("CP42/R7.1: APP_SHELL includes /js/ux.js and VERSION is bumped beyond pandora-v10", () => {
    const entries = new Set(precacheEntries());
    expect(entries.has("/js/ux.js")).toBe(true);
    const version = serviceWorkerVersion();
    expect(version).not.toBeNull();
    expect(version as number).toBeGreaterThan(10);
  });
});

describe("CP51 — torrents & discovery service worker policy (R8.2)", () => {
  test("CP51/R8.2: APP_SHELL includes new torrent/discovery modules and VERSION > 12", () => {
    const entries = new Set(precacheEntries());
    for (const mod of [
      "/js/torrents-meta.js",
      "/js/discovery.js",
      "/js/components/torrent-detail-sheet.js",
      "/js/pages/person.js",
    ]) {
      expect(entries.has(mod)).toBe(true);
    }
    const version = serviceWorkerVersion();
    expect(version).not.toBeNull();
    expect(version as number).toBeGreaterThan(12);
  });
});

describe("CP57 — smarter discovery service worker policy (R13.5)", () => {
  test("CP57/R13.5: APP_SHELL includes smart-discovery, collection, and calendar modules", () => {
    const entries = new Set(precacheEntries());
    for (const mod of [
      "/js/smart-discovery.js",
      "/js/pages/collection.js",
      "/js/pages/calendar.js",
    ]) {
      expect(entries.has(mod)).toBe(true);
    }
    const version = serviceWorkerVersion();
    expect(version).not.toBeNull();
    expect(version as number).toBeGreaterThan(12);
  });
});

describe("CP66 — cast support service worker & icon policy (R7.1, R7.2, R7.3)", () => {
  test("CP66/R7.2: APP_SHELL includes /js/cast.js and VERSION >= pandora-v15", () => {
    const entries = new Set(precacheEntries());
    expect(entries.has("/js/cast.js")).toBe(true);
    const version = serviceWorkerVersion();
    expect(version).not.toBeNull();
    expect(version as number).toBeGreaterThanOrEqual(15);
  });
});

describe("CP72 — theme manager precache & navigation invariants (R5.1, R5.2, R5.3)", () => {
  test("CP72/R5.1/R5.3: APP_SHELL includes theme assets and VERSION >= pandora-v16", () => {
    const entries = new Set(precacheEntries());
    expect(entries.has("/js/themes.js")).toBe(true);
    expect(entries.has("/css/themes.css")).toBe(true);
    const version = serviceWorkerVersion();
    expect(version).not.toBeNull();
    expect(version as number).toBeGreaterThanOrEqual(16);
    expect(entries.has("/css/app.css")).toBe(true);
  });

  test("CP72/R5.3: five-tab bottom navigation remains unchanged", async () => {
    // @ts-expect-error - plain JS frontend module (no type declarations)
    const { TAB_ITEMS } = await import("../../public/js/components/tab-bar.js");
    expect(TAB_ITEMS.map((tab: { id: string }) => tab.id)).toEqual([
      "movies",
      "tv",
      "search",
      "torrents",
      "settings",
    ]);
    expect(TAB_ITEMS).toHaveLength(5);
  });
});
