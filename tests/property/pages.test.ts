import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  TORRENT_FILTERS,
  TORRENT_TABS,
  TORRENT_PAGE_SECTIONS,
  classifyTorrentState,
  filterTorrents,
  formatSpeed,
  formatProgress,
  formatEta,
  torrentStateLabel,
  torrentActionForState,
  sectionsForTab,
// @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/pages/torrents.js";
import {
  SETTINGS_FIELDS,
  validateQbtUrl,
  buildSettingsPayload,
  planTestSequence,
  sourceLabel,
// @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/pages/settings.js";
import {
  buildPluginPills,
// @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/detail.js";

describe("CP21 — torrent state filters (R8.1)", () => {
  test("CP21/R8.1: filters cover All, Downloading, Seeding, Completed and Stopped", () => {
    expect(TORRENT_FILTERS.map((f: { key: string }) => f.key)).toEqual([
      "all",
      "downloading",
      "seeding",
      "completed",
      "stopped",
    ]);
    for (const filter of TORRENT_FILTERS) {
      expect(typeof filter.label).toBe("string");
      expect(filter.label.length).toBeGreaterThan(0);
    }
  });

  test("CP21/R8.1: every known qBittorrent state maps to one category", () => {
    const expected: Record<string, string> = {
      downloading: "downloading",
      metadl: "downloading",
      forcedmetadl: "downloading",
      queueddl: "downloading",
      stalleddl: "downloading",
      checkingdl: "downloading",
      forceddl: "downloading",
      allocating: "downloading",
      checkingresumedata: "downloading",
      moving: "downloading",
      uploading: "seeding",
      forcedup: "seeding",
      queuedup: "completed",
      stalledup: "completed",
      checkingup: "completed",
      completed: "completed",
      pauseddl: "stopped",
      pausedup: "stopped",
      error: "stopped",
      missingfiles: "stopped",
    };
    for (const [state, kind] of Object.entries(expected)) {
      expect(classifyTorrentState(state)).toBe(kind);
      expect(classifyTorrentState(`  ${state.toUpperCase()}  `)).toBe(kind);
    }
    expect(classifyTorrentState("something-unknown")).toBe("stopped");
    expect(classifyTorrentState(null)).toBe("stopped");
    expect(classifyTorrentState(undefined)).toBe("stopped");
  });

  test("CP21/R8.1: qBittorrent 5.x stopped states classify, label and act like paused (verified live on qBittorrent 5.3.1: stoppedDL)", () => {
    for (const state of ["stoppedDL", "stoppedUP", "stoppeddl", "stoppedup", " StoppedDL "]) {
      expect(classifyTorrentState(state)).toBe("stopped");
      expect(torrentStateLabel(state)).toBe("Paused");
      expect(torrentActionForState(state)).toBe("resume");
    }
    // 4.x paused names keep their behavior.
    expect(torrentStateLabel("pausedDL")).toBe("Paused");
    expect(torrentStateLabel("pausedUP")).toBe("Paused");
    expect(torrentActionForState("pausedDL")).toBe("resume");
    expect(torrentActionForState("pausedUP")).toBe("resume");
    // Active states still pause.
    expect(torrentActionForState("downloading")).toBe("pause");
    expect(torrentActionForState("stalledUP")).toBe("pause");
    expect(torrentActionForState("stoppedDL")).not.toBe("pause");
  });

  test("CP21/R8.1: filters partition any torrent list disjointly", () => {
    const knownStates = [
      "downloading",
      "metadl",
      "queueddl",
      "downloading",
      "uploading",
      "forcedup",
      "queuedup",
      "stalledup",
      "checkingup",
      "pauseddl",
      "pausedup",
      "error",
      "missingfiles",
      "moving",
      "allocating",
      "pausedDL",
      "StalledUP",
      "weird-state",
    ];
    const stateArb = fc.oneof(
      fc.constantFrom(...knownStates),
      fc.string({ maxLength: 20 }),
    );
    const rowArb = fc.record({
      hash: fc.string({ minLength: 1, maxLength: 12 }),
      state: stateArb,
    });
    fc.assert(
      fc.property(fc.array(rowArb, { maxLength: 25 }), (rows) => {
        const all = filterTorrents(rows, "all");
        expect(all.length).toBe(rows.length);
        const buckets = ["downloading", "seeding", "completed", "stopped"].map(
          (key) => filterTorrents(rows, key),
        );
        const total = buckets.reduce((sum, bucket) => sum + bucket.length, 0);
        expect(total).toBe(rows.length);
        // Each row lands in exactly one non-All bucket.
        const seenHashes = buckets.flat().map((row: { hash: string }) => row.hash);
        expect(seenHashes.sort()).toEqual(
          rows.map((row) => row.hash).sort(),
        );
        // Bucket membership agrees with the classifier.
        for (const key of ["downloading", "seeding", "completed", "stopped"]) {
          const bucket = filterTorrents(rows, key);
          for (const row of bucket) {
            expect(classifyTorrentState(row.state)).toBe(key);
          }
        }
      }),
    );
  });

  test("CP21/R8.1: state labels and pause/resume actions are deterministic", () => {
    expect(torrentStateLabel("downloading")).toBe("Downloading");
    expect(torrentStateLabel("uploading")).toBe("Seeding");
    expect(torrentStateLabel("pauseddl")).toBe("Paused");
    expect(torrentStateLabel("pausedup")).toBe("Paused");
    expect(torrentStateLabel("error")).toBe("Error");
    expect(torrentStateLabel("missingfiles")).toBe("Missing files");
    expect(torrentStateLabel("queueddl")).toBe("Queued");
    expect(torrentStateLabel("checkingdl")).toBe("Checking");
    expect(torrentStateLabel("stalledup")).toBe("Seeding");
    expect(torrentStateLabel("")).toBe("Unknown");

    expect(torrentActionForState("pauseddl")).toBe("resume");
    expect(torrentActionForState("pausedup")).toBe("resume");
    expect(torrentActionForState("downloading")).toBe("pause");
    expect(torrentActionForState("uploading")).toBe("pause");
    expect(torrentActionForState("queueddl")).toBe("pause");
  });
});

describe("CP21 — deterministic torrent formatting helpers (R8.1)", () => {
  test("CP21/R8.1: speed formatting is always a byte rate", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: 0, max: 10_000_000_000 }),
          fc.double({ min: 0, max: 1e9, noNaN: true }),
        ),
        (speed) => {
          const out = formatSpeed(speed);
          expect(out).toBe(formatSpeed(speed));
          expect(out).toMatch(/^\d+(\.\d)? (B|KB|MB|GB|TB|PB)\/s$/);
        },
      ),
    );
    expect(formatSpeed(0)).toBe("0 B/s");
    expect(formatSpeed(1024)).toBe("1 KB/s");
    expect(formatSpeed(-5)).toBe("0 B/s");
    expect(formatSpeed(null)).toBe("0 B/s");
    expect(formatSpeed(undefined)).toBe("0 B/s");
    expect(formatSpeed("abc")).toBe("0 B/s");
  });

  test("CP21/R8.1: progress formatting clamps to 0–100%", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.double({ min: -2, max: 3, noNaN: true }),
          fc.constantFrom(null, undefined, Number.NaN, "0.5", 0.5, 1, 0),
        ),
        (value) => {
          const out = formatProgress(value);
          expect(out).toBe(formatProgress(value));
          expect(out).toMatch(/^(100|[0-9]{1,2})%$/);
        },
      ),
    );
    expect(formatProgress(0)).toBe("0%");
    expect(formatProgress(0.456)).toBe("46%");
    expect(formatProgress(1)).toBe("100%");
    expect(formatProgress(1.4)).toBe("100%");
    expect(formatProgress(-0.2)).toBe("0%");
    expect(formatProgress(null)).toBe("0%");
    expect(formatProgress("not-a-number")).toBe("0%");
  });

  test("CP21/R8.1: ETA formatting handles Done, infinity and durations", () => {
    fc.assert(
      fc.property(fc.integer({ min: -100, max: 9000000 }), (seconds) => {
        const out = formatEta(seconds);
        expect(out).toBe(formatEta(seconds));
        if (seconds <= 0) expect(out).toBe("Done");
        else if (seconds >= 8640000) expect(out).toBe("∞");
        else expect(out).toMatch(/^(\d+h \d+m|\d+m \d+s|\d+s)$/);
      }),
    );
    expect(formatEta(0)).toBe("Done");
    expect(formatEta(null)).toBe("∞");
    expect(formatEta(undefined)).toBe("∞");
    expect(formatEta(Number.POSITIVE_INFINITY)).toBe("∞");
    expect(formatEta(8640000)).toBe("∞");
    expect(formatEta(45)).toBe("45s");
    expect(formatEta(65)).toBe("1m 5s");
    expect(formatEta(3600)).toBe("1h 0m");
    expect(formatEta(3725)).toBe("1h 2m");
  });
});

describe("CP24 — Torrents page tabs (R8.1)", () => {
  test("CP24/R8.1: the page has exactly a Torrents tab and a Plugins tab", () => {
    expect(TORRENT_TABS.map((t: { key: string }) => t.key)).toEqual([
      "torrents",
      "plugins",
    ]);
    for (const tab of TORRENT_TABS) {
      expect(typeof tab.label).toBe("string");
      expect((tab.label as string).length).toBeGreaterThan(0);
    }
  });

  test("CP24/R8.1: sections partition across tabs with unknown keys falling back", () => {
    expect(sectionsForTab("torrents")).toEqual(["stats", "filter", "list"]);
    expect(sectionsForTab("plugins")).toEqual(["plugins"]);
    expect(sectionsForTab("nonsense")).toEqual(["stats", "filter", "list"]);
    expect(sectionsForTab(undefined)).toEqual(["stats", "filter", "list"]);
  });

  test("CP24/R8.1: for any tab key, the sections are a non-empty partition of the page", () => {
    const sectionKeys = TORRENT_PAGE_SECTIONS as string[];
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom(...TORRENT_TABS.map((t: { key: string }) => t.key)),
          fc.string({ maxLength: 12 }),
          fc.constantFrom(null, undefined, 42, {}),
        ),
        (tabKey) => {
          const sections = sectionsForTab(tabKey);
          expect(Array.isArray(sections)).toBe(true);
          expect(sections.length).toBeGreaterThan(0);
          for (const s of sections) {
            expect(sectionKeys).toContain(s);
          }
          // Every tab's sections are disjoint from the other tab's.
          const torrentSections = sectionsForTab("torrents");
          const pluginSections = sectionsForTab("plugins");
          expect(
            torrentSections.filter((s: string) => pluginSections.includes(s)),
          ).toEqual([]);
          // The two tabs together cover every page section exactly once.
          expect([...torrentSections, ...pluginSections].sort()).toEqual(
            [...sectionKeys].sort(),
          );
        },
      ),
    );
  });
});

describe("CP26 — torrent sheet plugin pills (R11.1, R11.2)", () => {
  test("CP26/R11.1: pills are All plugins plus enabled plugins, sorted by label with fullName", () => {
    const pills = buildPluginPills([
      { name: "zeta", enabled: true, url: "https://z.example", categoryCount: 1, fullName: "Zeta Search" },
      { name: "alpha", enabled: true, url: "https://a.example", categoryCount: 0 },
      { name: "disabled-one", enabled: false, url: "https://d.example", categoryCount: 0, fullName: "Disabled One" },
    ]);
    expect(pills.map((p: { key: string }) => p.key)).toEqual(["all", "alpha", "zeta"]);
    expect(pills.map((p: { label: string }) => p.label)).toEqual([
      "All plugins",
      "alpha",
      "Zeta Search",
    ]);
  });

  test("CP26/R11.1: yts is selected by default only when present and enabled", () => {
    const selectedKey = (pills: Array<{ key: string; selected: boolean }>) =>
      pills.find((p: { selected: boolean }) => p.selected)?.key ?? null;
    expect(
      selectedKey(
        buildPluginPills([{ name: "yts", enabled: true, url: "https://y", categoryCount: 0 }]),
      ),
    ).toBe("yts");
    expect(
      selectedKey(
        buildPluginPills([{ name: "yts", enabled: false, url: "https://y", categoryCount: 0 }]),
      ),
    ).toBe("all");
    expect(
      selectedKey(
        buildPluginPills([{ name: "eztv", enabled: true, url: "https://e", categoryCount: 0 }]),
      ),
    ).toBe("all");
    expect(selectedKey(buildPluginPills([]))).toBe("all");
    expect(selectedKey(buildPluginPills(undefined))).toBe("all");
  });

  test("CP26/R11.2: an explicit valid selection wins; unknown or vanished selections fall back", () => {
    const plugins = [
      { name: "yts", enabled: true, url: "https://y", categoryCount: 0 },
      { name: "eztv", enabled: true, url: "https://e", categoryCount: 0 },
    ];
    const selectedKey = (pills: Array<{ key: string; selected: boolean }>) =>
      pills.find((p: { selected: boolean }) => p.selected)?.key ?? null;
    expect(selectedKey(buildPluginPills(plugins, "eztv"))).toBe("eztv");
    expect(selectedKey(buildPluginPills(plugins, "nope"))).toBe("yts");
    expect(
      selectedKey(
        buildPluginPills([{ name: "eztv", enabled: true, url: "https://e", categoryCount: 0 }], "yts"),
      ),
    ).toBe("all");
  });

  test("CP26/R11.1: property — exactly one selection, enabled-only plugin pills, distinct keys", () => {
    const pluginArb = fc.record({
      name: fc.stringMatching(/^[a-z][a-z0-9]{0,9}$/),
      enabled: fc.boolean(),
      url: fc.constantFrom("https://x.example", "https://y.example"),
      categoryCount: fc.nat(3),
      fullName: fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
    });
    const selectedArb = fc.option(fc.stringMatching(/^[a-z][a-z0-9]{0,9}$/), {
      nil: undefined,
    });
    fc.assert(
      fc.property(
        fc.array(pluginArb, { maxLength: 8 }),
        selectedArb,
        (plugins, selected) => {
          const pills = buildPluginPills(plugins, selected);
          // All plugins is always first.
          expect(pills[0].key).toBe("all");
          expect(pills[0].label).toBe("All plugins");
          // Keys are distinct.
          expect(new Set(pills.map((p: { key: string }) => p.key)).size).toBe(
            pills.length,
          );
          const enabled = plugins.filter(
            (p: { enabled: boolean }) => p.enabled === true,
          );
          // Every plugin pill is enabled and never a disabled one.
          for (const pill of pills.slice(1)) {
            expect(
              enabled.some((p: { name: string }) => p.name === pill.key),
            ).toBe(true);
          }
          // Exactly one selection.
          expect(
            pills.filter((p: { selected: boolean }) => p.selected).length,
          ).toBe(1);
          const chosen = pills.find((p: { selected: boolean }) => p.selected).key;
          const hasYts = enabled.some(
            (p: { name: string }) => p.name === "yts",
          );
          if (
            selected !== undefined &&
            pills.some((p: { key: string }) => p.key === selected)
          ) {
            expect(chosen).toBe(selected);
          } else {
            expect(chosen).toBe(hasYts ? "yts" : "all");
          }
        },
      ),
    );
  });
});

describe("CP22 — settings form payload builder (R8.2)", () => {
  test("CP22/R8.2: URL validation accepts only http(s) and strips credentials", () => {
    const valid = validateQbtUrl("  http://admin:secret@127.0.0.1:8081/qbt/  ");
    expect(valid.ok).toBe(true);
    expect(valid.value).toBe("http://127.0.0.1:8081/qbt");
    expect(validateQbtUrl("https://qbt.example.com")).toEqual({
      ok: true,
      value: "https://qbt.example.com",
    });
    for (const bad of [
      "",
      "   ",
      "ftp://example.com",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "not a url",
      "http://",
      null,
      undefined,
    ]) {
      const result = validateQbtUrl(bad);
      expect(result.ok).toBe(false);
      expect(typeof result.error).toBe("string");
      expect(result.error.length).toBeGreaterThan(0);
    }
  });

  test("CP22/R8.2: empty values are omitted, clear flags are included", () => {
    const allEmpty = buildSettingsPayload({
      tmdbCredential: "",
      qbtUrl: "   ",
      qbtApiKey: "",
      qbtUsername: " ",
      qbtPassword: "",
    });
    expect(allEmpty).toEqual({ ok: true, payload: {}, errors: {} });

    const withClear = buildSettingsPayload(
      { tmdbCredential: "new-key", qbtApiKey: "ignored" },
      { clear: { qbtApiKey: true, qbtUsername: true } },
    );
    expect(withClear.ok).toBe(true);
    expect(withClear.payload).toEqual({
      tmdbCredential: "new-key",
      clear: { qbtApiKey: true, qbtUsername: true },
    });
    expect(withClear.errors).toEqual({});
  });

  test("CP22/R8.2: arbitrary inputs produce a clean payload or URL errors", () => {
    const textArb = fc.oneof(
      fc.constantFrom("", "   ", "\t", " value ", "key-1234", "pass word "),
      fc.string({ maxLength: 20 }),
    );
    const urlArb = fc.constantFrom(
      "",
      "  ",
      "http://127.0.0.1:8081",
      "https://qbt.example.com/qbt/",
      "ftp://bad.example",
      "not a url",
      "http://user:pass@host:9000/path",
    );
    fc.assert(
      fc.property(
        fc.record({
          tmdbCredential: textArb,
          qbtUrl: urlArb,
          qbtApiKey: textArb,
          qbtUsername: textArb,
          qbtPassword: textArb,
        }),
        fc.record({
          tmdbCredential: fc.boolean(),
          qbtUrl: fc.boolean(),
          qbtApiKey: fc.boolean(),
          qbtUsername: fc.boolean(),
          qbtPassword: fc.boolean(),
        }),
        (form, clearFlags) => {
          const result = buildSettingsPayload(form, { clear: clearFlags });
          const flags = clearFlags as Record<string, boolean>;
          const values = form as Record<string, string>;
          expect(typeof result.ok).toBe("boolean");
          expect(typeof result.payload).toBe("object");
          expect(result.payload).not.toBeNull();
          expect(typeof result.errors).toBe("object");
          expect(result.errors).not.toBeNull();

          for (const field of SETTINGS_FIELDS as string[]) {
            if (flags[field]) {
              expect(result.payload.clear?.[field]).toBe(true);
              expect(result.payload[field]).toBeUndefined();
              continue;
            }
            const raw = values[field] ?? "";
            if (raw.trim() === "") {
              expect(result.payload[field]).toBeUndefined();
            }
          }
          if (Object.values(clearFlags).some(Boolean)) {
            expect(result.payload.clear).toBeDefined();
          } else {
            expect(result.payload.clear).toBeUndefined();
          }

          if (form.qbtUrl.trim() !== "" && !clearFlags.qbtUrl) {
            const valid = validateQbtUrl(form.qbtUrl);
            if (valid.ok) {
              expect(result.ok).toBe(true);
              expect(result.payload.qbtUrl).toBe(valid.value);
              expect(result.payload.qbtUrl).not.toMatch(/\/\/.*@/);
              expect(result.payload.qbtUrl).toMatch(/^https?:\/\//);
            } else {
              expect(result.ok).toBe(false);
              expect(result.errors.qbtUrl).toBeTruthy();
              expect(result.payload.qbtUrl).toBeUndefined();
            }
          }

          for (const [key, value] of Object.entries(result.payload)) {
            if (key === "clear") continue;
            expect(SETTINGS_FIELDS).toContain(key as string);
            expect(typeof value).toBe("string");
            expect((value as string).trim().length).toBeGreaterThan(0);
          }
        },
      ),
    );
  });

  test("CP22/R8.2: password is preserved verbatim; secret strings are trimmed", () => {
    const result = buildSettingsPayload({
      qbtPassword: "  spaced pass  ",
      qbtApiKey: "  key123  ",
      qbtUrl: " http://127.0.0.1:8081/ ",
    });
    expect(result.ok).toBe(true);
    expect(result.payload.qbtPassword).toBe("  spaced pass  ");
    expect(result.payload.qbtApiKey).toBe("key123");
    expect(result.payload.qbtUrl).toBe("http://127.0.0.1:8081");

    const invalid = buildSettingsPayload({
      qbtUrl: "ftp://bad",
      tmdbCredential: "key",
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.qbtUrl).toBeTruthy();
    expect(invalid.payload.tmdbCredential).toBe("key");
    expect(invalid.payload.qbtUrl).toBeUndefined();
  });

  test("CP22/R8.2: source labels cover saved, env and none", () => {
    expect(sourceLabel("saved")).toBe("Saved");
    expect(sourceLabel("env")).toBe("Environment");
    expect(sourceLabel("none")).toBe("Not set");
    expect(sourceLabel("bogus")).toBe("Not set");
  });
});

describe("CP23 — Test buttons save pending changes first (R8.3)", () => {
  test("CP23/R8.3: an empty form needs no save before testing", () => {
    expect(planTestSequence({})).toEqual({
      ok: true,
      payload: {},
      errors: {},
      shouldSave: false,
    });
    expect(
      planTestSequence({
        tmdbCredential: "  ",
        qbtUrl: "",
        qbtApiKey: "\t",
        qbtUsername: " ",
        qbtPassword: "",
      }),
    ).toMatchObject({ ok: true, shouldSave: false });
  });

  test("CP23/R8.3: any pending value or clear flag must be saved before testing", () => {
    expect(planTestSequence({ tmdbCredential: "key" })).toMatchObject({
      ok: true,
      shouldSave: true,
    });
    expect(
      planTestSequence({}, { clear: { tmdbCredential: true } }),
    ).toMatchObject({ ok: true, shouldSave: true });
    expect(
      planTestSequence({ qbtUrl: "http://127.0.0.1:8081" }),
    ).toMatchObject({ ok: true, shouldSave: true });
  });

  test("CP23/R8.3: an invalid form never saves and never tests", () => {
    const invalid = planTestSequence({ qbtUrl: "ftp://bad", tmdbCredential: "k" });
    expect(invalid.ok).toBe(false);
    expect(invalid.shouldSave).toBe(false);
    expect(invalid.errors.qbtUrl).toBeTruthy();
  });

  test("CP23/R8.3: arbitrary forms — shouldSave exactly when the payload is valid and non-empty", () => {
    const textArb = fc.oneof(
      fc.constantFrom("", "   ", "\t", " value ", "key-1234", "pass word "),
      fc.string({ maxLength: 20 }),
    );
    const urlArb = fc.constantFrom(
      "",
      "  ",
      "http://127.0.0.1:8081",
      "https://qbt.example.com/qbt/",
      "ftp://bad.example",
      "not a url",
    );
    fc.assert(
      fc.property(
        fc.record({
          tmdbCredential: textArb,
          qbtUrl: urlArb,
          qbtApiKey: textArb,
          qbtUsername: textArb,
          qbtPassword: textArb,
        }),
        fc.record({
          tmdbCredential: fc.boolean(),
          qbtUrl: fc.boolean(),
          qbtApiKey: fc.boolean(),
          qbtUsername: fc.boolean(),
          qbtPassword: fc.boolean(),
        }),
        (form, clearFlags) => {
          const plan = planTestSequence(form, { clear: clearFlags });
          const direct = buildSettingsPayload(form, { clear: clearFlags });
          expect(plan.ok).toBe(direct.ok);
          expect(plan.payload).toEqual(direct.payload);
          expect(plan.errors).toEqual(direct.errors);
          expect(plan.shouldSave).toBe(
            direct.ok && Object.keys(direct.payload).length > 0,
          );
        },
      ),
    );
  });
});
