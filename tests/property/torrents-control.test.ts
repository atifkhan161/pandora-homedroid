import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { QbtClient, validateTorrentAddUrl } from "../../server/lib/qbt.ts";
import { handleQbt } from "../../server/routes/qbt.ts";
import type { FetchLike } from "../../server/lib/http.ts";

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
