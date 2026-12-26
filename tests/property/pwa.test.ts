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

function precacheEntries(): string[] {
  const source = readFileSync(join(PUBLIC_DIR, "sw.js"), "utf8");
  const match = source.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  if (!match) return [];
  const body = match?.[1] ?? "";
  return [...body.matchAll(/"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((value): value is string => typeof value === "string");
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
