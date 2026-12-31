import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { THEME_PRESETS, THEME_MODES, THEME_MODE_KEY, LEGACY_THEME_KEY, THEME_PRESET_KEY, DEFAULT_THEME_MODE, DEFAULT_THEME_PRESET, contrastRatio, mixHex, resolveThemeMode, resolveThemePreset, getThemePreset, resolveEffectiveTheme, readStoredThemePrefs, saveThemePrefs, applyThemePrefs, watchSystemTheme } from "../../public/js/themes.js";

const HEX = /^#[0-9a-f]{6}$/;
const OPAQUE_TOKENS = [
  "bg",
  "surface",
  "surface2",
  "surface3",
  "fg",
  "muted",
  "accent",
  "accentStrong",
  "onAccent",
] as const;
const EXTRA_TOKENS = [
  "headerBg",
  "barBg",
  "border",
  "borderStrong",
  "backdrop",
  "shadow",
] as const;
const PRESET_IDS = [
  "default",
  "netflix",
  "prime",
  "disney",
  "max",
  "apple",
  "hulu",
  "crunchyroll",
  "paramount",
  "plex",
];

type Palette = Record<string, string>;
type Preset = {
  id: string;
  name: string;
  inspiration: string;
  radius: string;
  radiusSm: string;
  dark: Palette;
  light: Palette;
};

function presets(): Preset[] {
  return THEME_PRESETS as Preset[];
}

function makeClassList() {
  const set = new Set<string>();
  return {
    add: (name: string) => set.add(name),
    remove: (name: string) => set.delete(name),
    contains: (name: string) => set.has(name),
    toggle(name: string, force?: boolean) {
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name);
      else set.delete(name);
      return next;
    },
    toArray: () => [...set],
  };
}

function makeMeta() {
  let content = "#000000";
  return {
    get content() {
      return content;
    },
    getAttribute: (name: string) => (name === "content" ? content : null),
    setAttribute: (name: string, value: string) => {
      if (name === "content") content = String(value);
    },
  };
}

function makeDoc({ withMeta = true } = {}) {
  const meta = makeMeta();
  const classList = makeClassList();
  const documentElement: any = {
    classList,
    dataset: {} as Record<string, string>,
  };
  const doc: any = {
    documentElement,
    meta,
    querySelector(selector: string) {
      if (selector === 'meta[name="theme-color"]') {
        return withMeta ? meta : null;
      }
      return null;
    },
  };
  return { doc, meta, classList, documentElement };
}

function makeMedia({ matches = false, legacyOnly = false } = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const media: any = {
    matches,
    addEventListener(type: string, fn: () => void) {
      if (type !== "change") return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    emit(nextMatches: boolean) {
      media.matches = nextMatches;
      for (const fn of [...(listeners.get("change") ?? [])]) fn();
    },
    listenerCount: () => listeners.get("change")?.size ?? 0,
  };
  if (legacyOnly) {
    const legacy = new Set<() => void>();
    delete media.addEventListener;
    delete media.removeEventListener;
    media.addListener = (fn: () => void) => legacy.add(fn);
    media.removeListener = (fn: () => void) => legacy.delete(fn);
    media.legacyCount = () => legacy.size;
    media.legacyEmit = (nextMatches: boolean) => {
      media.matches = nextMatches;
      for (const fn of [...legacy]) fn();
    };
  }
  const win: any = {
    matchMedia(query: string) {
      expect(query).toBe("(prefers-color-scheme: light)");
      return media;
    },
  };
  return { win, media };
}

function makeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    store: map,
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

function makeThrowingStorage() {
  return {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
    removeItem() {
      throw new Error("denied");
    },
  };
}

describe("CP67 — curated OTT theme registry (R1.1, R1.2, R1.5)", () => {
  test("CP67/R1.1: registry contains exactly the 10 unique OTT preset IDs", () => {
    const ids = presets().map((p) => p.id);
    expect(ids).toEqual(PRESET_IDS);
    expect(new Set(ids).size).toBe(10);
  });

  test("CP67/R1.2/R1.5: every preset declares complete valid tokens, radii, and inspiration caption", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), (index) => {
        const preset = presets()[index]!;
        expect(typeof preset.name).toBe("string");
        expect(preset.name.length).toBeGreaterThan(0);
        expect(preset.inspiration).toMatch(/^Inspired by /);
        expect(preset.radius).toMatch(/^\d+px$/);
        expect(preset.radiusSm).toMatch(/^\d+px$/);

        for (const polarity of ["dark", "light"] as const) {
          const palette = preset[polarity];
          for (const token of OPAQUE_TOKENS) {
            expect(palette[token]).toMatch(HEX);
          }
          for (const token of EXTRA_TOKENS) {
            expect(typeof palette[token]).toBe("string");
            expect((palette[token] ?? "").length).toBeGreaterThan(0);
          }
          expect(palette.border).toMatch(/^rgba\(/);
          expect(palette.borderStrong).toMatch(/^rgba\(/);
          expect(palette.backdrop).toMatch(/^rgba\(/);
          expect(palette.shadow).toContain("px");
        }
      }),
      { numRuns: 20 },
    );
  });

  test("CP67/R1.2: default preset preserves the existing base tokens exactly", () => {
    const def = getThemePreset("default");
    expect(def.dark.bg).toBe("#0b0d12");
    expect(def.dark.surface).toBe("#12151d");
    expect(def.dark.surface2).toBe("#1a1f2b");
    expect(def.dark.surface3).toBe("#232a3a");
    expect(def.dark.fg).toBe("#e7e9ee");
    expect(def.dark.muted).toBe("#9aa3b2");
    expect(def.dark.accent).toBe("#7aa2ff");
    expect(def.dark.accentStrong).toBe("#4f7cff");
    expect(def.dark.onAccent).toBe("#06101f");
    expect(def.light.bg).toBe("#f6f7fb");
    expect(def.light.surface).toBe("#ffffff");
    expect(def.light.surface2).toBe("#eef1f7");
    expect(def.light.surface3).toBe("#e2e7f1");
    expect(def.light.fg).toBe("#121622");
    expect(def.light.muted).toBe("#5d6678");
    expect(def.light.accent).toBe("#2f5fe0");
    expect(def.light.accentStrong).toBe("#1f4bd0");
    expect(def.light.onAccent).toBe("#ffffff");
    expect(def.radius).toBe("14px");
    expect(def.radiusSm).toBe("10px");
  });
});

describe("CP68 — WCAG AA palette contrast (R1.3)", () => {
  test("CP68/R1.3: contrastRatio matches WCAG reference values and is symmetric", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#595959", "#fafafa")).toBeGreaterThanOrEqual(4.5);
  });

  test("CP68/R1.3: every dark and light palette passes all 11 AA pairs >= 4.5:1", () => {
    const pairs: Array<[string, keyof Palette]> = [
      ["fg", "bg"],
      ["fg", "surface"],
      ["fg", "surface2"],
      ["fg", "surface3"],
      ["muted", "bg"],
      ["muted", "surface"],
      ["muted", "surface2"],
      ["accent", "bg"],
      ["accent", "surface"],
      ["onAccent", "accent"],
      ["onAccent", "accentStrong"],
    ];
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9 }),
        fc.constantFrom("dark", "light"),
        (index, polarity) => {
          const palette = presets()[index]![polarity];
          for (const [fg, bg] of pairs) {
            const ratio = contrastRatio(palette[fg]!, palette[bg]!);
            expect(ratio).toBeGreaterThanOrEqual(4.5);
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  test("CP68/R1.3: mixHex is deterministic and clamps channels", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        (a, b) => {
          const hexA = `#${a.toString(16).padStart(2, "0").repeat(3)}`;
          const hexB = `#${b.toString(16).padStart(2, "0").repeat(3)}`;
          expect(mixHex(hexA, hexB, 0)).toBe(hexA);
          expect(mixHex(hexA, hexB, 1)).toBe(hexB);
          expect(mixHex(hexA, hexB, 0.15)).toMatch(HEX);
        },
      ),
      { numRuns: 30 },
    );
  });
});

describe("CP69 — theme resolution, persistence, DOM apply, and watcher (R2.1–R2.5, R3.2, R3.4)", () => {
  test("CP69/R2.1: resolveThemeMode accepts valid modes and defaults unknown input to dark", () => {
    expect(THEME_MODES).toEqual(["dark", "light", "system"]);
    expect(DEFAULT_THEME_MODE).toBe("dark");
    expect(DEFAULT_THEME_PRESET).toBe("default");
    expect(THEME_MODE_KEY).toBe("pandora-theme-mode");
    expect(LEGACY_THEME_KEY).toBe("pandora-theme");
    expect(THEME_PRESET_KEY).toBe("pandora-theme-preset");
    expect(resolveThemeMode("dark")).toBe("dark");
    expect(resolveThemeMode("light")).toBe("light");
    expect(resolveThemeMode("system")).toBe("system");
    const arbitraryInput = fc.oneof(
      fc.string(),
      fc.integer(),
      fc.boolean(),
      fc.double(),
      fc.constant(null),
      fc.constant(undefined),
    );
    fc.assert(
      fc.property(arbitraryInput, (raw) => {
        const mode = resolveThemeMode(raw);
        expect(["dark", "light", "system"]).toContain(mode);
      }),
      { numRuns: 50 },
    );
  });

  test("CP69/R2.3: resolveThemePreset falls back to default for unknown IDs", () => {
    for (const id of PRESET_IDS) {
      expect(resolveThemePreset(id)).toBe(id);
      expect(getThemePreset(id).id).toBe(id);
    }
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined)),
        (raw) => {
          const preset = resolveThemePreset(raw);
          expect(PRESET_IDS).toContain(preset);
        },
      ),
      { numRuns: 50 },
    );
    expect(resolveThemePreset("")).toBe("default");
    expect(resolveThemePreset(null)).toBe("default");
    expect(getThemePreset("nope").id).toBe("default");
  });

  test("CP69/R2.4: resolveEffectiveTheme resolves system polarity while preserving preset", () => {
    expect(
      resolveEffectiveTheme({ mode: "system", preset: "netflix", prefersLight: true }),
    ).toMatchObject({ polarity: "light", preset: "netflix" });
    expect(
      resolveEffectiveTheme({ mode: "system", preset: "netflix", prefersLight: false }),
    ).toMatchObject({ polarity: "dark", preset: "netflix" });
    expect(
      resolveEffectiveTheme({ mode: "light", preset: "plex", prefersLight: false }),
    ).toMatchObject({ polarity: "light", preset: "plex" });
    expect(
      resolveEffectiveTheme({ mode: "dark", preset: "plex", prefersLight: true }),
    ).toMatchObject({ polarity: "dark", preset: "plex" });
    const resolved = resolveEffectiveTheme({
      mode: "system",
      preset: "unknown",
      prefersLight: true,
    });
    expect(resolved.preset).toBe("default");
    expect(resolved.themeColor).toBe(getThemePreset("default").light.bg);
  });

  test("CP69/R2.2/R3.4: readStoredThemePrefs migrates legacy key and survives throwing storage", () => {
    expect(readStoredThemePrefs(makeStorage({ "pandora-theme": "light" }))).toEqual({
      mode: "light",
      preset: "default",
    });
    expect(
      readStoredThemePrefs(makeStorage({ "pandora-theme": "system", "pandora-theme-preset": "hulu" })),
    ).toEqual({ mode: "system", preset: "hulu" });
    expect(
      readStoredThemePrefs(
        makeStorage({
          "pandora-theme": "light",
          "pandora-theme-mode": "system",
          "pandora-theme-preset": "plex",
        }),
      ),
    ).toEqual({ mode: "system", preset: "plex" });
    expect(
      readStoredThemePrefs(
        makeStorage({ "pandora-theme-mode": "bogus", "pandora-theme-preset": "bogus" }),
      ),
    ).toEqual({ mode: "dark", preset: "default" });
    expect(readStoredThemePrefs(makeThrowingStorage())).toEqual({
      mode: "dark",
      preset: "default",
    });
    expect(readStoredThemePrefs()).toEqual({ mode: "dark", preset: "default" });
  });

  test("CP69/R2.2/R3.4: saveThemePrefs merges patches, validates, writes both keys, and swallows storage errors", () => {
    const storage = makeStorage();
    expect(saveThemePrefs({ mode: "light" }, storage)).toEqual({
      mode: "light",
      preset: "default",
    });
    expect(storage.getItem("pandora-theme-mode")).toBe("light");
    expect(storage.getItem("pandora-theme-preset")).toBe("default");

    expect(saveThemePrefs({ preset: "netflix" }, storage)).toEqual({
      mode: "light",
      preset: "netflix",
    });
    expect(storage.getItem("pandora-theme-preset")).toBe("netflix");

    expect(saveThemePrefs({ mode: "system", preset: "nope" }, storage)).toEqual({
      mode: "system",
      preset: "default",
    });

    const throwing = makeThrowingStorage();
    expect(saveThemePrefs({ mode: "light", preset: "hulu" }, throwing)).toEqual({
      mode: "light",
      preset: "hulu",
    });
    expect(saveThemePrefs({ preset: "prime" }, undefined)).toEqual({
      mode: "dark",
      preset: "prime",
    });
  });

  test("CP69/R3.2: applyThemePrefs updates classes, effective dataset.theme, preset, and theme-color", () => {
    const { doc, meta, classList, documentElement } = makeDoc();
    const { win } = makeMedia({ matches: true });
    const effective = applyThemePrefs({ mode: "system", preset: "netflix" }, { doc, win });
    expect(effective.polarity).toBe("light");
    expect(classList.contains("light")).toBe(true);
    expect(classList.contains("dark")).toBe(false);
    expect(documentElement.dataset.theme).toBe("light");
    expect(documentElement.dataset.themePreset).toBe("netflix");
    expect(meta.content).toBe(getThemePreset("netflix").light.bg);

    applyThemePrefs({ mode: "dark", preset: "default" }, { doc, win });
    expect(classList.contains("dark")).toBe(true);
    expect(classList.contains("light")).toBe(false);
    expect(documentElement.dataset.theme).toBe("dark");
    expect(documentElement.dataset.themePreset).toBe("default");
    expect(meta.content).toBe("#0b0d12");

    const noMeta = makeDoc({ withMeta: false });
    expect(() =>
      applyThemePrefs({ mode: "light", preset: "plex" }, { doc: noMeta.doc, win }),
    ).not.toThrow();
    expect(noMeta.documentElement.dataset.theme).toBe("light");
  });

  test("CP69/R2.5: watchSystemTheme re-applies only in system mode and unsubscribes", () => {
    const storage = makeStorage({
      "pandora-theme-mode": "system",
      "pandora-theme-preset": "plex",
    });
    const { doc, meta, classList, documentElement } = makeDoc();
    const { win, media } = makeMedia({ matches: false });
    const stop = watchSystemTheme({ doc, win, storage });

    expect(classList.contains("dark")).toBe(true);
    media.emit(true);
    expect(classList.contains("light")).toBe(true);
    expect(documentElement.dataset.theme).toBe("light");
    expect(documentElement.dataset.themePreset).toBe("plex");
    expect(meta.content).toBe(getThemePreset("plex").light.bg);

    storage.setItem("pandora-theme-mode", "dark");
    media.emit(false);
    expect(classList.contains("light")).toBe(true);
    expect(meta.content).toBe(getThemePreset("plex").light.bg);

    stop();
    expect(media.listenerCount()).toBe(0);
  });

  test("CP69/R2.5: watchSystemTheme supports legacy addListener and missing matchMedia", () => {
    const storage = makeStorage({ "pandora-theme-mode": "system" });
    const { doc, classList } = makeDoc();
    const { win, media } = makeMedia({ matches: false, legacyOnly: true });
    const stop = watchSystemTheme({ doc, win, storage });
    expect((media as any).legacyCount()).toBe(1);
    (media as any).legacyEmit(true);
    expect(classList.contains("light")).toBe(true);
    stop();
    expect((media as any).legacyCount()).toBe(0);

    const noMatch = watchSystemTheme({ doc, win: {}, storage });
    expect(typeof noMatch).toBe("function");
    expect(() => noMatch()).not.toThrow();
  });
});

const ROOT = join(import.meta.dir, "..", "..");
const PUBLIC_DIR = join(ROOT, "public");

function cssSource(): string {
  return readFileSync(join(PUBLIC_DIR, "css", "themes.css"), "utf8");
}

function indexSource(): string {
  return readFileSync(join(PUBLIC_DIR, "index.html"), "utf8");
}

function extractThemeScript(html: string): string {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(
    (match) => match[1] ?? "",
  );
  const themeScript = scripts.find((body) => body.includes("THEME_COLORS"));
  expect(themeScript).toBeTruthy();
  return themeScript!;
}

function parseThemeColors(script: string): Record<string, [string, string]> {
  const map: Record<string, [string, string]> = {};
  for (const match of script.matchAll(
    /([a-z]+):\s*\[\s*"(#[0-9a-fA-F]{6})"\s*,\s*"(#[0-9a-fA-F]{6})"\s*\]/g,
  )) {
    map[match[1]!] = [match[2]!, match[3]!];
  }
  return map;
}

function normalizeCssValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function cssBlock(css: string, selector: string): Record<string, string> | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  if (!match) return null;
  const declarations: Record<string, string> = {};
  for (const part of (match[1] ?? "").split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const name = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    if (name.startsWith("--app-")) declarations[name] = normalizeCssValue(value);
  }
  return declarations;
}

function runPrePaintScript(script: string, { storage, prefersLight = false }: {
  storage: { getItem: (key: string) => string | null };
  prefersLight?: boolean;
}) {
  const { doc, meta, classList, documentElement } = makeDoc();
  const media = { matches: prefersLight };
  const win: any = { matchMedia: () => media };
  // Execute the exact inline script with fake browser globals.
  const fn = new Function("window", "document", "localStorage", script);
  fn(win, doc, storage);
  return { classList, documentElement, meta };
}

describe("CP70 — stylesheet parity, link order, inline map, and pre-paint script (R1.4, R3.1–R3.4)", () => {
  const DISPLAY_TOKENS: Array<[string, (preset: Preset, polarity: "dark" | "light") => string]> = [
    ["--app-bg", (p, pol) => p[pol].bg!],
    ["--app-surface", (p, pol) => p[pol].surface!],
    ["--app-surface-2", (p, pol) => p[pol].surface2!],
    ["--app-surface-3", (p, pol) => p[pol].surface3!],
    ["--app-fg", (p, pol) => p[pol].fg!],
    ["--app-muted", (p, pol) => p[pol].muted!],
    ["--app-accent", (p, pol) => p[pol].accent!],
    ["--app-accent-strong", (p, pol) => p[pol].accentStrong!],
    ["--app-on-accent", (p, pol) => p[pol].onAccent!],
    ["--app-header-bg", (p, pol) => p[pol].headerBg!],
    ["--app-bar-bg", (p, pol) => p[pol].barBg!],
    ["--app-border", (p, pol) => p[pol].border!],
    ["--app-border-strong", (p, pol) => p[pol].borderStrong!],
    ["--app-backdrop", (p, pol) => p[pol].backdrop!],
    ["--app-shadow", (p, pol) => p[pol].shadow!],
    ["--app-radius", (p) => p.radius],
    ["--app-radius-sm", (p) => p.radiusSm],
  ];

  test("CP70/R1.4: themes.css defines both polarity blocks for every preset with exact token values", () => {
    const css = cssSource();
    for (const preset of presets()) {
      for (const polarity of ["dark", "light"] as const) {
        const selector = `html.${polarity}[data-theme-preset="${preset.id}"]`;
        const block = cssBlock(css, selector);
        expect(block, `missing CSS block for ${selector}`).not.toBeNull();
        for (const [token, expected] of DISPLAY_TOKENS) {
          expect(block![token], `${selector} ${token}`).toBe(
            normalizeCssValue(expected(preset, polarity)),
          );
        }
      }
    }
  });

  test("CP70/R3.1: index.html links themes.css after app.css", () => {
    const html = indexSource();
    const appIndex = html.indexOf('href="/css/app.css"');
    const themesIndex = html.indexOf('href="/css/themes.css"');
    expect(appIndex).toBeGreaterThan(-1);
    expect(themesIndex).toBeGreaterThan(appIndex);
  });

  test("CP70/R3.3: inline THEME_COLORS map matches registry dark.bg and light.bg exactly", () => {
    const map = parseThemeColors(extractThemeScript(indexSource()));
    expect(Object.keys(map).sort()).toEqual([...PRESET_IDS].sort());
    for (const preset of presets()) {
      expect(map[preset.id]).toEqual([preset.dark.bg!, preset.light.bg!]);
    }
  });

  test("CP70/R3.1/R3.2: inline pre-paint script resolves saved mode/preset and updates DOM + meta", () => {
    const script = extractThemeScript(indexSource());
    const saved = runPrePaintScript(script, {
      storage: makeStorage({
        "pandora-theme-mode": "system",
        "pandora-theme-preset": "netflix",
      }),
      prefersLight: true,
    });
    expect(saved.classList.contains("light")).toBe(true);
    expect(saved.classList.contains("dark")).toBe(false);
    expect(saved.documentElement.dataset.theme).toBe("light");
    expect(saved.documentElement.dataset.themePreset).toBe("netflix");
    expect(saved.meta.content).toBe("#fafafa");

    const legacy = runPrePaintScript(script, {
      storage: makeStorage({ "pandora-theme": "light" }),
      prefersLight: false,
    });
    expect(legacy.classList.contains("light")).toBe(true);
    expect(legacy.documentElement.dataset.theme).toBe("light");
    expect(legacy.documentElement.dataset.themePreset).toBe("default");
    expect(legacy.meta.content).toBe("#f6f7fb");

    const unknown = runPrePaintScript(script, {
      storage: makeStorage({ "pandora-theme-preset": "bogus" }),
      prefersLight: true,
    });
    expect(unknown.classList.contains("dark")).toBe(true);
    expect(unknown.documentElement.dataset.theme).toBe("dark");
    expect(unknown.documentElement.dataset.themePreset).toBe("default");
    expect(unknown.meta.content).toBe("#0b0d12");
  });

  test("CP70/R3.4: inline pre-paint script falls back to default dark when storage throws", () => {
    const script = extractThemeScript(indexSource());
    const result = runPrePaintScript(script, {
      storage: makeThrowingStorage() as any,
    });
    expect(result.classList.contains("dark")).toBe(true);
    expect(result.classList.contains("light")).toBe(false);
    expect(result.documentElement.dataset.theme).toBe("dark");
    expect(result.documentElement.dataset.themePreset).toBe("default");
    expect(result.meta.content).toBe("#0b0d12");
  });
});

// @ts-expect-error - plain JS frontend module (no type declarations)
import { SETTINGS_FIELDS, buildSettingsPayload } from "../../public/js/pages/settings.js";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { isSettingsDirty } from "../../public/js/ux.js";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { shouldShowThemeReset, nextPresetIndex } from "../../public/js/themes.js";

describe("CP71 — appearance isolation from settings server state (R4.5)", () => {
  test("CP71/R4.5: theme keys are absent from SETTINGS_FIELDS and settings payloads", () => {
    expect(SETTINGS_FIELDS).toEqual([
      "tmdbCredential",
      "qbtUrl",
      "qbtApiKey",
      "qbtUsername",
      "qbtPassword",
    ]);
    const built = buildSettingsPayload({
      themeMode: "light",
      themePreset: "netflix",
      "pandora-theme-mode": "light",
      "pandora-theme-preset": "plex",
    });
    expect(built.ok).toBe(true);
    expect(built.payload).toEqual({});
  });

  test("CP71/R4.5: isSettingsDirty stays false when only theme prefs change", () => {
    const formValues = {
      tmdbCredential: "",
      qbtUrl: "",
      qbtApiKey: "",
      qbtUsername: "",
      qbtPassword: "",
    };
    for (const mode of ["dark", "light", "system"]) {
      for (const preset of PRESET_IDS) {
        expect(isSettingsDirty({ ...formValues, themeMode: mode, themePreset: preset }, {})).toBe(false);
      }
    }
    expect(isSettingsDirty({ ...formValues, tmdbCredential: "abc" }, {})).toBe(true);
  });

  test("CP71/R4.5: settings page Appearance code uses themes.js and never posts theme state", () => {
    const source = readFileSync(join(PUBLIC_DIR, "js", "pages", "settings.js"), "utf8");
    expect(source).toContain('from "../themes.js"');
    expect(source).not.toContain('THEME_STORAGE_KEY = "pandora-theme"');
    expect(source).not.toMatch(/saveSettings\s*\(\s*\{[^}]*theme/i);
  });
});

describe("CP73 — reset visibility, keyboard model, and gallery metadata (R4.1–R4.4, R4.6)", () => {
  test("CP73/R4.6: shouldShowThemeReset is true for any non-default mode or preset", () => {
    expect(shouldShowThemeReset({ mode: "dark", preset: "default" })).toBe(false);
    expect(shouldShowThemeReset({ mode: "light", preset: "default" })).toBe(true);
    expect(shouldShowThemeReset({ mode: "system", preset: "default" })).toBe(true);
    expect(shouldShowThemeReset({ mode: "dark", preset: "netflix" })).toBe(true);
  });

  test("CP73/R4.6: default reset prefs are dark + default and persist through saveThemePrefs", () => {
    const storage = makeStorage({ "pandora-theme-mode": "light", "pandora-theme-preset": "hulu" });
    const reset = saveThemePrefs({ mode: "dark", preset: "default" }, storage);
    expect(reset).toEqual({ mode: "dark", preset: "default" });
    expect(shouldShowThemeReset(reset)).toBe(false);
    expect(storage.getItem("pandora-theme-mode")).toBe("dark");
    expect(storage.getItem("pandora-theme-preset")).toBe("default");
  });

  test("CP73/R4.4: nextPresetIndex wraps by 1 horizontally and by columns vertically", () => {
    expect(nextPresetIndex(0, "ArrowRight", 10, 2)).toBe(1);
    expect(nextPresetIndex(0, "ArrowLeft", 10, 2)).toBe(9);
    expect(nextPresetIndex(0, "ArrowDown", 10, 2)).toBe(2);
    expect(nextPresetIndex(0, "ArrowUp", 10, 2)).toBe(8);
    expect(nextPresetIndex(9, "ArrowDown", 10, 2)).toBe(1);
    expect(nextPresetIndex(5, "Home", 10, 2)).toBe(0);
    expect(nextPresetIndex(5, "End", 10, 2)).toBe(9);
    expect(nextPresetIndex(5, "Enter", 10, 2)).toBe(5);
    expect(nextPresetIndex(0, "ArrowRight", 10, 3)).toBe(1);
    expect(nextPresetIndex(1, "ArrowDown", 10, 3)).toBe(4);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9 }),
        fc.constantFrom("ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End", "x"),
        fc.integer({ min: 2, max: 5 }),
        (index, key, columns) => {
          const next = nextPresetIndex(index, key, 10, columns);
          expect(Number.isInteger(next)).toBe(true);
          expect(next).toBeGreaterThanOrEqual(0);
          expect(next).toBeLessThan(10);
        },
      ),
      { numRuns: 50 },
    );
  });

  test("CP73/R4.1/R4.2/R4.3: every preset exposes gallery metadata for its swatch card", () => {
    for (const preset of presets()) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.inspiration.startsWith("Inspired by ")).toBe(true);
      expect(preset.dark.bg).toMatch(HEX);
      expect(preset.dark.surface).toMatch(HEX);
      expect(preset.dark.accent).toMatch(HEX);
      expect(preset.light.bg).toMatch(HEX);
      expect(preset.light.surface).toMatch(HEX);
      expect(preset.light.accent).toMatch(HEX);
      expect(preset.radius).toMatch(/^\d+px$/);
    }
  });
});
