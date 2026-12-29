import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { QbtClient, validateTorrentAddUrl } from "../../server/lib/qbt.ts";
import { handleQbt } from "../../server/routes/qbt.ts";
import type { FetchLike } from "../../server/lib/http.ts";
import {
  parseTorrentReleaseMeta,
  filterAndSortTorrentResults,
  planSearchFallback,
  validateDirectAddUrl,
  // @ts-expect-error - plain JS frontend module (no type declarations)
} from "../../public/js/torrents-meta.js";

interface RecordedCall {
  url: string;
  method: string;
  body: string;
}

function makeStub(overrides: (url: URL, method: string, body: string) => Response | null = () => null) {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : init?.body ? String(init.body) : "";
    calls.push({ url: rawUrl, method, body });

    const custom = overrides(url, method, body);
    if (custom) return custom;

    if (url.pathname === "/api/v2/auth/login") {
      return new Response("Ok.", { headers: { "set-cookie": "SID=stub; Path=/" } });
    }
    if (url.pathname === "/api/v2/torrents/info") {
      return Response.json([
        {
          hash: "abc123def456",
          name: "Test.Torrent.1080p",
          state: "downloading",
          progress: 0.4,
          size: 1000,
          num_seeds: 10,
          num_leechs: 2,
          dlspeed: 512,
          upspeed: 128,
          eta: 60,
          ratio: 0.35,
          save_path: "/media/Downloads",
          magnet_uri: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
          added_on: 1700000000,
          tracker: "udp://tracker.example:80",
        },
      ]);
    }
    if (url.pathname === "/api/v2/transfer/info") {
      return Response.json({ dl_info_speed: 512, up_info_speed: 128, free_space_on_disk: 10_000_000 });
    }
    if (url.pathname === "/api/v2/transfer/speedLimitsMode") {
      return new Response("1");
    }
    if (url.pathname === "/api/v2/torrents/files") {
      return Response.json([
        { index: 0, name: "movie.mkv", size: 900, progress: 0.5, priority: 1 },
        { index: 1, name: "sample.mkv", size: 100, progress: 0, priority: 0 },
      ]);
    }
    return new Response("Ok.");
  };
  return { calls, fetchImpl };
}

const ENV = {
  QBT_URL: "http://127.0.0.1:8081",
  QBT_API_KEY: "qbt_test_key",
};

describe("CP43 — direct torrent URL / magnet validation (R3.2, R3.3, R8.1)", () => {
  test("CP43/R3.2: accepts valid magnet:? (btih/btmh) and http(s) URLs", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-fA-F0-9]{40}$/),
        (hex) => {
          const magnet = `magnet:?xt=urn:btih:${hex}&dn=Example`;
          expect(validateTorrentAddUrl(magnet)).toBe(magnet);
        },
      ),
    );
    expect(validateTorrentAddUrl("https://example.com/file.torrent")).toBe(
      "https://example.com/file.torrent",
    );
    expect(validateTorrentAddUrl("http://127.0.0.1/test.torrent")).toBe(
      "http://127.0.0.1/test.torrent",
    );
  });

  test("CP43/R3.3: rejects unsupported schemes, malformed magnets, blanks, and control chars with 400", async () => {
    const badInputs = [
      "",
      "   ",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "ftp://example.com/a.torrent",
      "magnet:?dn=NoHash",
      "magnet:?xt=urn:sha1:abc",
      "https://example.com/a\n.torrent",
      `https://example.com/${"a".repeat(4100)}`,
    ];
    for (const url of badInputs) {
      expect(() => validateTorrentAddUrl(url)).toThrow();
      const stub = makeStub();
      const res = await handleQbt(
        new Request("http://localhost/api/qbt/add", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url }),
        }),
        { env: ENV, fetchImpl: stub.fetchImpl },
      );
      expect(res.status).toBe(400);
      expect(stub.calls.length).toBe(0);
    }
  });
});

describe("CP44 — qBittorrent control routes contract & validation (R1.1–R1.4, R2.2–R2.3, R8.1)", () => {
  test("CP44/R1.1: delete defaults deleteFiles to false and calls torrents/delete", async () => {
    const stub = makeStub();
    const res = await handleQbt(
      new Request("http://localhost/api/qbt/torrents/abc123/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, hash: "abc123", deleteFiles: false });
    const call = stub.calls.find((c) => c.url.includes("/api/v2/torrents/delete"));
    expect(call).toBeDefined();
    expect(call?.body).toContain("deleteFiles=false");
  });

  test("CP44/R1.3: Pause All and Resume All call torrents/stop and torrents/start with hashes=all", async () => {
    for (const [action, endpoint] of [
      ["pause", "/api/v2/torrents/stop"],
      ["resume", "/api/v2/torrents/start"],
    ] as const) {
      const stub = makeStub();
      const res = await handleQbt(
        new Request(`http://localhost/api/qbt/torrents/all/${action}`, {
          method: "POST",
        }),
        { env: ENV, fetchImpl: stub.fetchImpl },
      );
      expect(res.status).toBe(200);
      const call = stub.calls.find((c) => c.url.includes(endpoint));
      expect(call?.body).toContain("hashes=all");
    }

    const stub = makeStub();
    const bad = await handleQbt(
      new Request("http://localhost/api/qbt/torrents/all/explode", {
        method: "POST",
      }),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(bad.status).toBe(400);
  });

  test("CP44/R1.4: transfer speed-mode validates boolean enabled and toggles speedLimitsMode", async () => {
    const stub = makeStub((url) =>
      url.pathname === "/api/v2/transfer/speedLimitsMode" ? new Response("0") : null,
    );
    const bad = await handleQbt(
      new Request("http://localhost/api/qbt/transfer/speed-mode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: "yes" }),
      }),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(bad.status).toBe(400);

    const ok = await handleQbt(
      new Request("http://localhost/api/qbt/transfer/speed-mode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      }),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, enabled: true });
    expect(
      stub.calls.some((c) => c.url.includes("/api/v2/transfer/toggleSpeedLimitsMode")),
    ).toBe(true);
  });

  test("CP44/R2.2-R2.3: files GET and file-priority POST enforce integer ids and 0/1 priority", async () => {
    const stub = makeStub();
    const filesRes = await handleQbt(
      new Request("http://localhost/api/qbt/torrents/abc123/files"),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(filesRes.status).toBe(200);
    const filesJson = (await filesRes.json()) as { files: { index: number }[] };
    expect(filesJson.files.length).toBe(2);

    const badPriority = await handleQbt(
      new Request("http://localhost/api/qbt/torrents/abc123/file-priority", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [0], priority: 9 }),
      }),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(badPriority.status).toBe(400);

    const okPriority = await handleQbt(
      new Request("http://localhost/api/qbt/torrents/abc123/file-priority", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [1], priority: 0 }),
      }),
      { env: ENV, fetchImpl: stub.fetchImpl },
    );
    expect(okPriority.status).toBe(200);
    const call = stub.calls.find((c) => c.url.includes("/api/v2/torrents/filePrio"));
    expect(call?.body).toContain("id=1");
    expect(call?.body).toContain("priority=0");
  });

  test("CP44/R2.1: torrents() and transferInfo() expose extended metadata and altSpeedEnabled", async () => {
    const stub = makeStub();
    const client = new QbtClient({
      baseUrl: ENV.QBT_URL,
      apiKey: ENV.QBT_API_KEY,
      fetchImpl: stub.fetchImpl,
    });
    const list = await client.torrents();
    expect(list[0]?.savePath).toBe("/media/Downloads");
    expect(list[0]?.ratio).toBe(0.35);
    expect(list[0]?.magnetUri).toContain("magnet:?xt=urn:btih:");
    const transfer = await client.transferInfo();
    expect(transfer.altSpeedEnabled).toBe(true);
  });
});

describe("CP45 — torrent release metadata parsing, filtering & sorting (R4.1–R4.3)", () => {
  test("CP45/R4.1: parseTorrentReleaseMeta parses resolution and codec safely without throwing", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (fileName) => {
        const meta = parseTorrentReleaseMeta(fileName);
        expect(["4k", "1080p", "720p", "other"]).toContain(meta.resolution);
        expect(["hevc", "x264", "other"]).toContain(meta.codec);
      }),
    );
    expect(parseTorrentReleaseMeta("Dune.2021.2160p.UHD.x265.HDR")).toEqual({
      resolution: "4k",
      codec: "hevc",
    });
    expect(parseTorrentReleaseMeta("Heat.1995.1080p.BluRay.x264")).toEqual({
      resolution: "1080p",
      codec: "x264",
    });
    expect(parseTorrentReleaseMeta("Show.S01E01.720p.HEVC")).toEqual({
      resolution: "720p",
      codec: "hevc",
    });
  });

  test("CP45/R4.2-R4.3: filterAndSortTorrentResults filters strictly and maintains sort order", () => {
    const GB = 1024 ** 3;
    const rowsArb = fc.array(
      fc.record({
        fileName: fc.constantFrom(
          "Movie.2020.2160p.x265",
          "Movie.2020.1080p.x264",
          "Movie.2020.720p.WEB-DL",
          "Movie.2020.DVDRip",
        ),
        sizeBytes: fc.integer({ min: 100_000, max: 18 * GB }),
        seeders: fc.integer({ min: 0, max: 5000 }),
      }),
      { maxLength: 25 },
    );

    fc.assert(
      fc.property(
        rowsArb,
        fc.constantFrom("all", "4k", "1080p", "720p"),
        fc.constantFrom("any", "2", "5", "10"),
        fc.constantFrom("seeders", "size"),
        (rows, quality, maxSizeGb, sortBy) => {
          const out = filterAndSortTorrentResults(rows, { quality, maxSizeGb, sortBy });
          if (quality === "all" && maxSizeGb === "any") {
            expect(out.length).toBe(rows.length);
          }
          for (const row of out) {
            if (quality !== "all") {
              expect(parseTorrentReleaseMeta(row.fileName).resolution).toBe(quality);
            }
            if (maxSizeGb !== "any") {
              expect(row.sizeBytes).toBeLessThanOrEqual(Number(maxSizeGb) * GB);
            }
          }
          for (let i = 1; i < out.length; i += 1) {
            if (sortBy === "seeders") {
              expect(out[i - 1].seeders).toBeGreaterThanOrEqual(out[i].seeders);
            } else {
              expect(out[i - 1].sizeBytes).toBeLessThanOrEqual(out[i].sizeBytes);
            }
          }
        },
      ),
    );
    expect(validateDirectAddUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateDirectAddUrl("https://example.com/a.torrent").ok).toBe(true);
  });
});

describe("CP46 — smart plugin fallback state machine (R5.1–R5.4)", () => {
  test("CP46/R5.1-R5.4: never auto-falls back when already on all or after fallbackUsed", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("all", "yts", "eztv"),
        fc.integer({ min: 0, max: 20 }),
        fc.constantFrom("empty", "results", "partial", "error"),
        fc.boolean(),
        fc.boolean(),
        (selectedPlugin, resultCount, outcome, autoFallback, fallbackUsed) => {
          const plan = planSearchFallback({
            selectedPlugin,
            resultCount,
            outcome,
            autoFallback,
            fallbackUsed,
          });
          if (selectedPlugin === "all" || fallbackUsed) {
            expect(plan.action).not.toBe("auto-all");
          }
          if (selectedPlugin === "all" || resultCount > 0 || outcome !== "empty") {
            expect(plan.action).toBe("none");
          }
          if (
            selectedPlugin !== "all" &&
            resultCount === 0 &&
            outcome === "empty" &&
            autoFallback &&
            !fallbackUsed
          ) {
            expect(plan.action).toBe("auto-all");
            expect(plan.nextFallbackUsed).toBe(true);
          }
        },
      ),
    );
  });

  test("CP46/R5.3: zero retry loop after fallback search returns 0 on all plugins", () => {
    expect(
      planSearchFallback({
        selectedPlugin: "all",
        resultCount: 0,
        outcome: "empty",
        autoFallback: true,
        fallbackUsed: true,
      }).action,
    ).toBe("none");
  });
});
