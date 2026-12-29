import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import path from "node:path";
import { handleRequest } from "../../server/app.ts";
import { guardBaseUrl, type FetchLike } from "../../server/lib/http.ts";
import {
  QbtAuthError,
  QbtClient,
  QbtNotConfiguredError,
  QbtSearchError,
  QbtUnreachableError,
  resolvePluginName,
  type QbtClientOptions,
  type QbtPlugin,
} from "../../server/lib/qbt.ts";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const publicDir = path.join(repoRoot, "public");

let envCounter = 0;
function emptyEnv(extra: Record<string, string> = {}): Record<string, string> {
  envCounter += 1;
  return {
    PANDORA_DATA_DIR: `/tmp/pandora-qbt-test-${process.pid}-${envCounter}-missing`,
    ...extra,
  };
}

interface RecordedCall {
  url: URL;
  method: string;
  headers: Headers;
  body: string | null;
}

function recordingFetch(
  handler: (call: RecordedCall) => Response | Promise<Response>,
): { calls: RecordedCall[]; fetchImpl: FetchLike } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(raw);
    const headers = new Headers(init?.headers);
    let body: string | null = null;
    if (init?.body !== undefined && init?.body !== null) {
      body =
        typeof init.body === "string"
          ? init.body
          : await new Response(init.body).text();
    }
    const call: RecordedCall = {
      url,
      method: (init?.method ?? "GET").toUpperCase(),
      headers,
      body,
    };
    calls.push(call);
    return await handler(call);
  };
  return { calls, fetchImpl };
}

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function textRes(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

function formOf(call: RecordedCall): URLSearchParams {
  return new URLSearchParams(call.body ?? "");
}

function fakeClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms: number) => {
      time += ms;
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

const SEARCH_ROW = {
  fileName: "The.Matrix.1999.1080p.BluRay.x264",
  fileSize: 123456789,
  fileUrl: "https://site.example/download/abc.torrent",
  descrLink: "https://site.example/desc/abc",
  siteUrl: "https://site.example/torrents/abc",
  nbSeeders: 42,
  nbLeechers: 7,
  engineName: "SiteOne",
};

function searchServer(options: {
  plugins?: unknown;
  statuses?: string[];
  startStatus?: number;
  statusStatus?: number;
  resultsStatus?: number;
  results?: unknown[];
} = {}): { calls: RecordedCall[]; fetchImpl: FetchLike } {
  const plugins = options.plugins ?? [
    { name: "SiteOne", enabled: true, url: "https://site.example", categories: [1, 2] },
  ];
  const statuses = options.statuses ?? ["Running", "Stopped"];
  let statusIndex = 0;
  return recordingFetch((call) => {
    const p = call.url.pathname;
    if (p === "/api/v2/search/plugins") {
      return jsonRes(plugins);
    }
    if (p === "/api/v2/search/start") {
      if (options.startStatus && options.startStatus !== 200) {
        return textRes("err", options.startStatus);
      }
      return jsonRes({ id: 42 });
    }
    if (p === "/api/v2/search/status") {
      if (options.statusStatus && options.statusStatus !== 200) {
        return textRes("err", options.statusStatus);
      }
      const status = statuses[Math.min(statusIndex, statuses.length - 1)]!;
      statusIndex += 1;
      return jsonRes([{ id: 42, status }]);
    }
    if (p === "/api/v2/search/results") {
      if (options.resultsStatus && options.resultsStatus !== 200) {
        return textRes("err", options.resultsStatus);
      }
      const results = options.results ?? [SEARCH_ROW];
      return jsonRes({ results, status: "Stopped", total: results.length });
    }
    if (p === "/api/v2/search/stop" || p === "/api/v2/search/delete") {
      return textRes("Ok.");
    }
    if (p === "/api/v2/auth/login") {
      return textRes("Ok.", 200, { "set-cookie": "SID=test-session; HttpOnly; path=/" });
    }
    return textRes("not found", 404);
  });
}

// ---------- CP12 — qBittorrent auth (R4.1) ----------

describe("CP12 — qBittorrent auth strategies (R4.1)", () => {
  test("CP12/R4.1: API key mode sends Authorization Bearer and never logs in", async () => {
    const keyArb = fc.stringMatching(/^qbt_[A-Za-z0-9]{4,24}$/);
    await fc.assert(
      fc.asyncProperty(keyArb, async (apiKey) => {
        const { calls, fetchImpl } = recordingFetch((call) => {
          if (call.url.pathname === "/api/v2/search/plugins") return jsonRes([]);
          return textRes("not found", 404);
        });
        const client = new QbtClient({
          baseUrl: "http://127.0.0.1:8081",
          apiKey,
          fetchImpl,
        });
        await client.plugins();
        expect(calls.length).toBe(1);
        const call = calls[0]!;
        expect(call.headers.get("authorization")).toBe(`Bearer ${apiKey}`);
        expect(calls.some((c) => c.url.pathname === "/api/v2/auth/login")).toBe(false);
        expect(call.headers.get("referer")).toBe("http://127.0.0.1:8081");
        expect(call.headers.get("origin")).toBe("http://127.0.0.1:8081");
      }),
      { numRuns: 15 },
    );
  });

  test("CP12/R4.1: cookie mode captures SID or QBT_SID_<port> and sends Referer/Origin", async () => {
    const cookieNameArb = fc.constantFrom("SID", "QBT_SID_8081", "QBT_SID_12345");
    await fc.assert(
      fc.asyncProperty(
        cookieNameArb,
        fc.stringMatching(/^[A-Za-z0-9_-]{4,20}$/),
        async (cookieName, password) => {
          const { calls, fetchImpl } = recordingFetch((call) => {
            if (call.url.pathname === "/api/v2/auth/login") {
              return textRes("Ok.", 200, {
                "set-cookie": `${cookieName}=sess_${password}; HttpOnly; path=/`,
              });
            }
            if (call.url.pathname === "/api/v2/search/plugins") return jsonRes([]);
            return textRes("not found", 404);
          });
          const client = new QbtClient({
            baseUrl: "http://127.0.0.1:8081",
            username: "admin",
            password,
            fetchImpl,
          });
          await client.plugins();

          const loginCalls = calls.filter(
            (c) => c.url.pathname === "/api/v2/auth/login",
          );
          expect(loginCalls.length).toBe(1);
          expect(loginCalls[0]!.method).toBe("POST");
          const form = formOf(loginCalls[0]!);
          expect(form.get("username")).toBe("admin");
          expect(form.get("password")).toBe(password);
          expect(loginCalls[0]!.headers.get("referer")).toBe("http://127.0.0.1:8081");
          expect(loginCalls[0]!.headers.get("origin")).toBe("http://127.0.0.1:8081");

          const apiCalls = calls.filter((c) => c.url.pathname !== "/api/v2/auth/login");
          expect(apiCalls.length).toBe(1);
          expect(apiCalls[0]!.headers.get("cookie")).toBe(
            `${cookieName}=sess_${password}`,
          );
          expect(apiCalls[0]!.headers.get("authorization")).toBeNull();
          expect(apiCalls[0]!.headers.get("referer")).toBe("http://127.0.0.1:8081");
          expect(apiCalls[0]!.headers.get("origin")).toBe("http://127.0.0.1:8081");
        },
      ),
      { numRuns: 12 },
    );
  });

  test("CP12/R4.1: login returning Fails. or no cookie produces QbtAuthError", async () => {
    const fails = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      username: "admin",
      password: "wrong",
      fetchImpl: async () => textRes("Fails.", 200),
    });
    await expect(fails.plugins()).rejects.toBeInstanceOf(QbtAuthError);

    const noCookie = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      username: "admin",
      password: "x",
      fetchImpl: async () => textRes("Ok.", 200),
    });
    await expect(noCookie.plugins()).rejects.toBeInstanceOf(QbtAuthError);

    const unauthorized = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      username: "admin",
      password: "x",
      fetchImpl: async () => textRes("", 401),
    });
    await expect(unauthorized.plugins()).rejects.toBeInstanceOf(QbtAuthError);
  });

  test("CP12/R4.1: a 403 re-logins exactly once and retries the request", async () => {
    let loginCount = 0;
    let protectedCount = 0;
    const { calls, fetchImpl } = recordingFetch((call) => {
      if (call.url.pathname === "/api/v2/auth/login") {
        loginCount += 1;
        return textRes("Ok.", 200, {
          "set-cookie": `QBT_SID_8081=session_${loginCount}; HttpOnly; path=/`,
        });
      }
      if (call.url.pathname === "/api/v2/search/plugins") {
        protectedCount += 1;
        if (protectedCount === 1) return textRes("Forbidden", 403);
        return jsonRes([]);
      }
      return textRes("not found", 404);
    });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      username: "admin",
      password: "secret",
      fetchImpl,
    });
    const result = await client.plugins();
    expect(result).toEqual([]);
    expect(loginCount).toBe(2);
    expect(protectedCount).toBe(2);
    const lastProtected = calls.filter(
      (c) => c.url.pathname === "/api/v2/search/plugins",
    );
    expect(lastProtected[1]!.headers.get("cookie")).toBe(
      "QBT_SID_8081=session_2",
    );
    expect(
      formOf(calls.find((c) => c.url.pathname === "/api/v2/auth/login")!).get(
        "username",
      ),
    ).toBe("admin");
  });

  test("CP12/R4.1: a persistent 403 fails after one re-login (no retry loop)", async () => {
    let loginCount = 0;
    let protectedCount = 0;
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      username: "admin",
      password: "secret",
      fetchImpl: async (input) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
        );
        if (url.pathname === "/api/v2/auth/login") {
          loginCount += 1;
          return textRes("Ok.", 200, {
            "set-cookie": `SID=sess${loginCount}; path=/`,
          });
        }
        protectedCount += 1;
        return textRes("Forbidden", 403);
      },
    });
    await expect(client.plugins()).rejects.toBeInstanceOf(QbtAuthError);
    expect(loginCount).toBe(2);
    expect(protectedCount).toBe(2);
  });

  test("CP12/R4.1: API key mode 403 does not attempt login", async () => {
    const { calls, fetchImpl } = recordingFetch(() => textRes("Forbidden", 403));
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl,
    });
    await expect(client.plugins()).rejects.toBeInstanceOf(QbtAuthError);
    expect(calls.length).toBe(1);
    expect(calls[0]!.url.pathname).toBe("/api/v2/search/plugins");
  });

  test("CP12/R4.1: missing credentials throws QbtNotConfiguredError", () => {
    expect(
      () => new QbtClient({ baseUrl: "http://127.0.0.1:8081" }),
    ).toThrow(QbtNotConfiguredError);
    expect(
      () => new QbtClient({ baseUrl: "http://127.0.0.1:8081", username: "admin" }),
    ).toThrow(QbtNotConfiguredError);
  });

  test("CP12/R4.1: timeout and network failures map to QbtUnreachableError", async () => {
    const timeoutClient = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: async () => {
        const err = new Error("timed out");
        err.name = "TimeoutError";
        throw err;
      },
    });
    await expect(timeoutClient.plugins()).rejects.toBeInstanceOf(
      QbtUnreachableError,
    );
    const networkClient = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(networkClient.plugins()).rejects.toBeInstanceOf(
      QbtUnreachableError,
    );
  });
});

// ---------- CP13 — search lifecycle cleanup (R4.2) ----------

describe("CP13 — search lifecycle cleanup (R4.2)", () => {
  test("CP13/R4.2: success, timeout and upstream error always stop and delete the job", async () => {
    const scenarioArb = fc.constantFrom("success", "timeout", "upstream_error");
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        const clock = fakeClock();
        const server = searchServer(
          scenario === "success"
            ? { statuses: ["Running", "Stopped"] }
            : scenario === "timeout"
              ? { statuses: ["Running"] }
              : { statusStatus: 500 },
        );
        const client = new QbtClient({
          baseUrl: "http://127.0.0.1:8081",
          apiKey: "qbt_key",
          fetchImpl: server.fetchImpl,
          pollIntervalMs: 500,
          searchTimeoutMs: 1500,
          sleep: clock.sleep,
          now: clock.now,
        });

        if (scenario === "upstream_error") {
          await expect(client.search("The Matrix")).rejects.toBeDefined();
        } else {
          const outcome = await client.search("The Matrix");
          expect(outcome.partial).toBe(scenario === "timeout");
          expect(outcome.results.length).toBe(1);
        }

        const stopCalls = server.calls.filter(
          (c) => c.url.pathname === "/api/v2/search/stop",
        );
        const deleteCalls = server.calls.filter(
          (c) => c.url.pathname === "/api/v2/search/delete",
        );
        expect(stopCalls.length).toBe(1);
        expect(deleteCalls.length).toBe(1);
        expect(stopCalls[0]!.method).toBe("POST");
        expect(deleteCalls[0]!.method).toBe("POST");
        expect(formOf(stopCalls[0]!).get("id")).toBe("42");
        expect(formOf(deleteCalls[0]!).get("id")).toBe("42");
      }),
      { numRuns: 6 },
    );
  });

  test("CP13/R4.2: search starts with pattern/plugins=enabled/category=all, polls and fetches results", async () => {
    const clock = fakeClock();
    const server = searchServer({ statuses: ["Running", "Running", "Stopped"] });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: server.fetchImpl,
      pollIntervalMs: 500,
      searchTimeoutMs: 15000,
      sleep: clock.sleep,
      now: clock.now,
    });
    const outcome = await client.search("  The Matrix  ");
    expect(outcome.partial).toBe(false);
    expect(outcome.results.length).toBe(1);
    expect(outcome.results[0]!.fileName).toBe(SEARCH_ROW.fileName);
    expect(outcome.plugins.length).toBe(1);

    const start = server.calls.find((c) => c.url.pathname === "/api/v2/search/start");
    expect(start).toBeDefined();
    expect(start!.method).toBe("POST");
    const form = formOf(start!);
    expect(form.get("pattern")).toBe("The Matrix");
    expect(form.get("plugins")).toBe("enabled");
    expect(form.get("category")).toBe("all");
    const statusCalls = server.calls.filter(
      (c) => c.url.pathname === "/api/v2/search/status",
    );
    expect(statusCalls.length).toBe(3);
    expect(statusCalls[0]!.url.searchParams.get("id")).toBe("42");
    const resultsCall = server.calls.find(
      (c) => c.url.pathname === "/api/v2/search/results",
    );
    expect(resultsCall!.url.searchParams.get("id")).toBe("42");
    expect(clock.now()).toBe(1000);
  });

  test("CP13/R4.2: timeout returns partial results and still cleans up", async () => {
    const clock = fakeClock();
    const server = searchServer({ statuses: ["Running"] });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: server.fetchImpl,
      pollIntervalMs: 500,
      searchTimeoutMs: 1200,
      sleep: clock.sleep,
      now: clock.now,
    });
    const outcome = await client.search("Matrix");
    expect(outcome.partial).toBe(true);
    expect(outcome.results.length).toBe(1);
    expect(clock.now()).toBeGreaterThanOrEqual(1200);
    expect(
      server.calls.filter((c) => c.url.pathname === "/api/v2/search/stop").length,
    ).toBe(1);
    expect(
      server.calls.filter((c) => c.url.pathname === "/api/v2/search/delete").length,
    ).toBe(1);
  });

  test("CP13/R4.2: no enabled plugins produces no_plugins before start", async () => {
    const server = searchServer({ plugins: [{ name: "p", enabled: false }] });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: server.fetchImpl,
    });
    try {
      await client.search("Matrix");
      throw new Error("expected search to fail");
    } catch (err) {
      expect(err).toBeInstanceOf(QbtSearchError);
      expect((err as QbtSearchError).code).toBe("no_plugins");
      expect((err as QbtSearchError).status).toBe(503);
      expect((err as QbtSearchError).message.toLowerCase()).toContain("plugin");
    }
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/start"),
    ).toBe(false);
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/stop"),
    ).toBe(false);
  });

  test("CP13/R4.2: HTTP 409 produces a distinct search_slots_full error with no cleanup", async () => {
    const server = searchServer({ startStatus: 409 });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: server.fetchImpl,
    });
    try {
      await client.search("Matrix");
      throw new Error("expected search to fail");
    } catch (err) {
      expect(err).toBeInstanceOf(QbtSearchError);
      expect((err as QbtSearchError).code).toBe("search_slots_full");
      expect((err as QbtSearchError).status).toBe(409);
    }
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/stop"),
    ).toBe(false);
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/delete"),
    ).toBe(false);
  });

  test("CP13/R4.2: cleanup still attempts delete when stop fails", async () => {
    const clock = fakeClock();
    const base = searchServer({ statuses: ["Stopped"] });
    const fetchImpl: FetchLike = async (input, init) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(raw);
      const result = await base.fetchImpl(input, init);
      if (url.pathname === "/api/v2/search/stop") {
        return textRes("boom", 500);
      }
      return result;
    };
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl,
      sleep: clock.sleep,
      now: clock.now,
    });
    const outcome = await client.search("Matrix");
    expect(outcome.partial).toBe(false);
    expect(
      base.calls.filter((c) => c.url.pathname === "/api/v2/search/stop").length,
    ).toBe(1);
    expect(
      base.calls.filter((c) => c.url.pathname === "/api/v2/search/delete").length,
    ).toBe(1);
  });
});

// ---------- CP25 — plugin-scoped search (R11.3) ----------

describe("CP25 — plugin-scoped search (R11.3)", () => {
  test("CP25/R11.3: a valid enabled plugin name is sent as the plugins param and the job still cleans up", async () => {
    const clock = fakeClock();
    const server = searchServer({ statuses: ["Running", "Stopped"] });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: server.fetchImpl,
      pollIntervalMs: 500,
      searchTimeoutMs: 1500,
      sleep: clock.sleep,
      now: clock.now,
    });
    const outcome = await client.search("The Matrix", { plugin: "SiteOne" });
    expect(outcome.results.length).toBe(1);
    const start = server.calls.find(
      (c) => c.url.pathname === "/api/v2/search/start",
    );
    expect(start).toBeDefined();
    expect(formOf(start!).get("plugins")).toBe("SiteOne");
    expect(formOf(start!).get("pattern")).toBe("The Matrix");
    expect(formOf(start!).get("category")).toBe("all");
    expect(
      server.calls.filter((c) => c.url.pathname === "/api/v2/search/stop")
        .length,
    ).toBe(1);
    expect(
      server.calls.filter((c) => c.url.pathname === "/api/v2/search/delete")
        .length,
    ).toBe(1);
  });

  test("CP25/R11.3: absent, null, empty or whitespace plugin keeps plugins=enabled", async () => {
    const server = searchServer({ statuses: ["Stopped"] });
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: server.fetchImpl,
    });
    for (const plugin of [undefined, null, "", "   "]) {
      await client.search("Matrix", { plugin: plugin as string | undefined });
    }
    const starts = server.calls.filter(
      (c) => c.url.pathname === "/api/v2/search/start",
    );
    expect(starts.length).toBe(4);
    for (const call of starts) {
      expect(formOf(call).get("plugins")).toBe("enabled");
    }
  });

  test("CP25/R11.3: unknown or disabled plugin names are rejected with no job started", async () => {
    const cases: Array<{ plugins: unknown[]; plugin: string }> = [
      {
        plugins: [
          { name: "SiteOne", enabled: true, url: "https://site.example", categories: [1] },
        ],
        plugin: "yts",
      },
      {
        plugins: [
          { name: "Other", enabled: true, url: "https://other.example", categories: [1] },
          { name: "SiteOne", enabled: false, url: "https://site.example", categories: [1] },
        ],
        plugin: "SiteOne",
      },
      {
        plugins: [
          { name: "SiteOne", enabled: true, url: "https://site.example", categories: [1] },
          { name: "SiteTwo", enabled: false, url: "https://site2.example", categories: [1] },
        ],
        plugin: "SiteTwo",
      },
    ];
    for (const { plugins, plugin } of cases) {
      const server = searchServer({ plugins, statuses: ["Stopped"] });
      const client = new QbtClient({
        baseUrl: "http://127.0.0.1:8081",
        apiKey: "qbt_key",
        fetchImpl: server.fetchImpl,
      });
      let rejected = false;
      try {
        await client.search("Matrix", { plugin });
      } catch (err) {
        rejected = true;
        const typed = err as { status?: number; message?: string };
        expect(typed.status).toBe(400);
        expect((typed.message ?? "").toLowerCase()).toContain("plugin");
      }
      expect(rejected).toBe(true);
      expect(
        server.calls.some((c) => c.url.pathname === "/api/v2/search/start"),
      ).toBe(false);
      expect(
        server.calls.some((c) => c.url.pathname === "/api/v2/search/stop"),
      ).toBe(false);
    }
  });

  test("CP25/R11.3: property — the requested plugin is sent iff enabled, else rejected without a job", async () => {
    const nameArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,9}$/);
    const pluginsArb = fc.array(
      fc.record({
        name: nameArb,
        enabled: fc.boolean(),
        url: fc.constantFrom("https://a.example", "https://b.example"),
        categories: fc.constant([1]),
      }),
      { maxLength: 6 },
    );
    const requestedArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,9}$/);
    await fc.assert(
      fc.asyncProperty(pluginsArb, requestedArb, async (plugins, requested) => {
        const server = searchServer({ plugins, statuses: ["Stopped"] });
        const client = new QbtClient({
          baseUrl: "http://127.0.0.1:8081",
          apiKey: "qbt_key",
          fetchImpl: server.fetchImpl,
        });
        const isEnabled = plugins.some(
          (p) => p.enabled === true && p.name === requested,
        );
        if (!isEnabled) {
          let rejected = false;
          try {
            await client.search("Matrix", { plugin: requested });
          } catch {
            rejected = true;
          }
          expect(rejected).toBe(true);
          expect(
            server.calls.some((c) => c.url.pathname === "/api/v2/search/start"),
          ).toBe(false);
        } else {
          const outcome = await client.search("Matrix", { plugin: requested });
          expect(outcome.results.length).toBe(1);
          const start = server.calls.find(
            (c) => c.url.pathname === "/api/v2/search/start",
          );
          expect(formOf(start!).get("plugins")).toBe(requested);
          expect(
            server.calls.filter((c) => c.url.pathname === "/api/v2/search/stop")
              .length,
          ).toBe(1);
          expect(
            server.calls.filter(
              (c) => c.url.pathname === "/api/v2/search/delete",
            ).length,
          ).toBe(1);
        }
      }),
      { numRuns: 24 },
    );
  });
});

// ---------- CP15 — download flow (R4.4) ----------

describe("CP15 — download flow (R4.4)", () => {
  const fileUrlArb = fc.constantFrom(
    "https://site.example/download/abc.torrent",
    "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Matrix",
  );
  const pluginNameArb = fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/);

  test("CP15/R4.4: known pluginName calls search/downloadTorrent with torrentUrl and pluginName", async () => {
    await fc.assert(
      fc.asyncProperty(fileUrlArb, pluginNameArb, async (fileUrl, pluginName) => {
        const { calls, fetchImpl } = recordingFetch(() => textRes("Ok."));
        const client = new QbtClient({
          baseUrl: "http://127.0.0.1:8081",
          apiKey: "qbt_key",
          fetchImpl,
        });
        const result = await client.download(fileUrl, pluginName);
        expect(result.ok).toBe(true);
        expect(result.via).toBe("downloadTorrent");
        expect(calls.length).toBe(1);
        const call = calls[0]!;
        expect(call.method).toBe("POST");
        expect(call.url.pathname).toBe("/api/v2/search/downloadTorrent");
        const form = formOf(call);
        expect(form.get("torrentUrl")).toBe(fileUrl);
        expect(form.get("pluginName")).toBe(pluginName);
        expect(
          calls.some((c) => c.url.pathname === "/api/v2/torrents/add"),
        ).toBe(false);
      }),
      { numRuns: 15 },
    );
  });

  test("CP15/R4.4: missing pluginName falls back to torrents/add with urls=", async () => {
    const { calls, fetchImpl } = recordingFetch(() => textRes("Ok."));
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl,
    });
    const fileUrl = "magnet:?xt=urn:btih:abc&dn=Matrix";
    const result = await client.download(fileUrl, undefined);
    expect(result.ok).toBe(true);
    expect(result.via).toBe("torrents_add");
    expect(calls.length).toBe(1);
    expect(calls[0]!.url.pathname).toBe("/api/v2/torrents/add");
    expect(formOf(calls[0]!).get("urls")).toBe(fileUrl);
  });

  test("CP15/R4.4: first call failure falls back to torrents/add", async () => {
    const failureArb = fc.constantFrom(400, 404, 405, 500, 503);
    await fc.assert(
      fc.asyncProperty(
        fileUrlArb,
        pluginNameArb,
        failureArb,
        async (fileUrl, pluginName, failureStatus) => {
          const { calls, fetchImpl } = recordingFetch((call) => {
            if (call.url.pathname === "/api/v2/search/downloadTorrent") {
              return textRes("nope", failureStatus);
            }
            if (call.url.pathname === "/api/v2/torrents/add") {
              return textRes("Ok.");
            }
            return textRes("not found", 404);
          });
          const client = new QbtClient({
            baseUrl: "http://127.0.0.1:8081",
            apiKey: "qbt_key",
            fetchImpl,
          });
          const result = await client.download(fileUrl, pluginName);
          expect(result.ok).toBe(true);
          expect(result.via).toBe("torrents_add");
          expect(calls.length).toBe(2);
          expect(calls[0]!.url.pathname).toBe("/api/v2/search/downloadTorrent");
          expect(calls[1]!.url.pathname).toBe("/api/v2/torrents/add");
          expect(formOf(calls[1]!).get("urls")).toBe(fileUrl);
        },
      ),
      { numRuns: 15 },
    );
  });

  test("CP15/R4.4: first call throwing still falls back; both failing throws", async () => {
    const throwThenOk: FetchLike = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      );
      if (url.pathname === "/api/v2/search/downloadTorrent") {
        throw new TypeError("fetch failed");
      }
      return textRes("Ok.");
    };
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: throwThenOk,
    });
    const ok = await client.download("https://site/file.torrent", "SiteOne");
    expect(ok.via).toBe("torrents_add");

    const bothFail = recordingFetch(() => textRes("Fails.", 500));
    const client2 = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl: bothFail.fetchImpl,
    });
    await expect(
      client2.download("https://site/file.torrent", "SiteOne"),
    ).rejects.toBeDefined();
    expect(bothFail.calls.map((c) => c.url.pathname)).toEqual([
      "/api/v2/search/downloadTorrent",
      "/api/v2/torrents/add",
    ]);
  });

  test("CP15/R4.4: invalid fileUrl is rejected without fetching", async () => {
    const { calls, fetchImpl } = recordingFetch(() => textRes("Ok."));
    const client = new QbtClient({
      baseUrl: "http://127.0.0.1:8081",
      apiKey: "qbt_key",
      fetchImpl,
    });
    for (const bad of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "not a url"]) {
      await expect(client.download(bad, "SiteOne")).rejects.toBeDefined();
    }
    expect(calls.length).toBe(0);
  });
});

// ---------- CP16 — base URL guard (R4.6) ----------

describe("CP16 — qBittorrent URL guard (R4.6)", () => {
  test("CP16/R4.6: guardBaseUrl accepts only http(s) and strips credentials", () => {
    const hostArb = fc
      .array(fc.stringMatching(/^[a-z][a-z0-9]{0,9}$/), { minLength: 1, maxLength: 3 })
      .map((labels) => labels.join("."));
    const urlArb = fc
      .tuple(
        fc.constantFrom("http", "https"),
        hostArb,
        fc.option(fc.stringMatching(/^[A-Za-z0-9._-]{1,12}$/), { nil: undefined }),
        fc.option(fc.integer({ min: 1024, max: 65535 }), { nil: undefined }),
        fc.constantFrom("", "/", "/qbt", "/qbt/"),
      )
      .map(([proto, host, cred, port, pathname]) => {
        const auth = cred ? `${cred}:${cred}@` : "";
        const portPart = port !== undefined ? `:${port}` : "";
        return `${proto}://${auth}${host}${portPart}${pathname}`;
      });
    fc.assert(
      fc.property(urlArb, (raw) => {
        const parsed = new URL(guardBaseUrl(raw));
        expect(["http:", "https:"]).toContain(parsed.protocol);
        expect(parsed.username).toBe("");
        expect(parsed.password).toBe("");
      }),
    );
    for (const bad of [
      "ftp://example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "gopher://example.com",
      "not a url",
      "",
      "192.168.1.5:8081",
    ]) {
      expect(() => guardBaseUrl(bad)).toThrow();
    }
    expect(guardBaseUrl("http://admin:secret@127.0.0.1:8081/")).toBe(
      "http://127.0.0.1:8081",
    );
  });
});

// ---------- resolvePluginName ----------

describe("resolvePluginName", () => {
  const plugins: QbtPlugin[] = [
    { name: "SiteOne", enabled: true, url: "https://site.example/plugins/one", categoryCount: 1, fullName: "" },
    { name: "MagnetCat", enabled: false, url: "http://magnet.example:8080", categoryCount: 2, fullName: "" },
  ];

  test("prefers engineName from the result, then matches siteUrl host to plugin url host", () => {
    expect(
      resolvePluginName(
        { engineName: "DirectEngine", siteUrl: "https://site.example/x" },
        plugins,
      ),
    ).toBe("DirectEngine");
    expect(
      resolvePluginName({ siteUrl: "https://site.example/torrent/1" }, plugins),
    ).toBe("SiteOne");
    expect(
      resolvePluginName({ siteUrl: "http://magnet.example:8080/t" }, plugins),
    ).toBe("MagnetCat");
    expect(
      resolvePluginName({ siteUrl: "https://unknown.example/t" }, plugins),
    ).toBeNull();
    expect(resolvePluginName({ siteUrl: "not a url" }, plugins)).toBeNull();
    expect(resolvePluginName(null, plugins)).toBeNull();
    expect(resolvePluginName({ engineName: "  " }, [])).toBeNull();
  });

  test("property: host match returns a plugin name, mismatched host returns null", () => {
    const hostArb = fc.constantFrom("site.example", "magnet.example", "other.example");
    fc.assert(
      fc.property(hostArb, (host) => {
        const resolved = resolvePluginName(
          { siteUrl: `https://${host}/some/path` },
          plugins,
        );
        if (host === "site.example") expect(resolved).toBe("SiteOne");
        else if (host === "magnet.example") expect(resolved).toBe("MagnetCat");
        else expect(resolved).toBeNull();
      }),
    );
  });
});

// ---------- Routes: POST/GET /api/qbt/* ----------

interface QbtRouteOptions {
  env?: Record<string, string>;
  fetchImpl: FetchLike;
  searchTimeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

async function callQbtRoute(
  method: string,
  pathname: string,
  body: unknown,
  options: QbtRouteOptions,
): Promise<Response> {
  const request = new Request(`http://localhost${pathname}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return handleRequest(request, {
    publicDir,
    env: options.env ?? emptyEnv({ QBT_API_KEY: "qbt_route_key" }),
    fetchImpl: options.fetchImpl,
    qbtSearchTimeoutMs: options.searchTimeoutMs,
    qbtPollIntervalMs: options.pollIntervalMs,
    qbtSleep: options.sleep,
    qbtNow: options.now,
  });
}

async function readJson(res: Response): Promise<any> {
  return (await res.json()) as any;
}

describe("qBittorrent routes with stubbed fetch", () => {
  test("POST /api/qbt/search filters/ranks, resolves plugins, cleans up, and returns meta", async () => {
    const clock = fakeClock();
    const results = [
      {
        fileName: "The.Matrix.1999.1080p.BluRay.x264",
        fileSize: 123456789,
        fileUrl: "https://1337x.example/download/1",
        descrLink: "https://1337x.example/desc/1",
        siteUrl: "https://1337x.example/torrent/1",
        nbSeeders: 50,
        nbLeechers: 5,
        engineName: "1337x",
      },
      {
        fileName: "The.Matrix.1999.720p.WEB-DL",
        fileSize: 5000000,
        fileUrl: "https://old.example/download/2",
        descrLink: "https://old.example/desc/2",
        siteUrl: "https://old.example/torrent/2",
        nbSeeders: 10,
        nbLeechers: 1,
      },
      {
        fileName: "Unrelated.Movie.2020.1080p",
        fileSize: 1000,
        fileUrl: "https://old.example/download/3",
        descrLink: "https://old.example/desc/3",
        siteUrl: "https://old.example/torrent/3",
        nbSeeders: 99999,
        nbLeechers: 0,
      },
    ];
    const server = searchServer({
      plugins: [
        { name: "1337x", enabled: true, url: "https://1337x.example", categories: [1] },
        { name: "Old", enabled: true, url: "https://old.example", categories: [1, 2] },
      ],
      statuses: ["Running", "Stopped"],
      results,
    });
    const res = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "The Matrix 1999", matchTitle: "The Matrix", year: 1999 },
      {
        fetchImpl: server.fetchImpl,
        searchTimeoutMs: 2000,
        pollIntervalMs: 500,
        sleep: clock.sleep,
        now: clock.now,
      },
    );
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.pattern).toBe("The Matrix 1999");
    expect(body.partial).toBe(false);
    expect(body.totalRaw).toBe(3);
    expect(body.results.length).toBe(2);
    expect(body.results[0].fileName).toBe("The.Matrix.1999.1080p.BluRay.x264");
    expect(body.results[0].pluginName).toBe("1337x");
    expect(body.results[0].score).toBeGreaterThanOrEqual(body.results[1].score);
    expect(body.results[0].seeders).toBeGreaterThan(body.results[1].seeders);
    expect(body.results[1].pluginName).toBe("Old");
    expect(body.results[0].seeders).toBe(50);
    expect(body.results[0].sizeBytes).toBe(123456789);
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/stop"),
    ).toBe(true);
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/delete"),
    ).toBe(true);
  });

  test("POST /api/qbt/search timeout returns partial results", async () => {
    const clock = fakeClock();
    const server = searchServer({ statuses: ["Running"] });
    const res = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "Matrix", matchTitle: "Matrix" },
      {
        fetchImpl: server.fetchImpl,
        searchTimeoutMs: 1000,
        pollIntervalMs: 500,
        sleep: clock.sleep,
        now: clock.now,
      },
    );
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.partial).toBe(true);
    expect(body.results.length).toBe(1);
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/stop"),
    ).toBe(true);
    expect(
      server.calls.some((c) => c.url.pathname === "/api/v2/search/delete"),
    ).toBe(true);
  });

  test("POST /api/qbt/search maps 409, no plugins, unconfigured and upstream errors", async () => {
    const slots = searchServer({ startStatus: 409 });
    const slotsRes = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "Matrix", matchTitle: "Matrix" },
      { fetchImpl: slots.fetchImpl },
    );
    expect(slotsRes.status).toBe(409);
    expect((await readJson(slotsRes)).error.code).toBe("search_slots_full");

    const noPlugins = searchServer({ plugins: [{ name: "p", enabled: false }] });
    const noPluginsRes = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "Matrix", matchTitle: "Matrix" },
      { fetchImpl: noPlugins.fetchImpl },
    );
    expect(noPluginsRes.status).toBe(503);
    expect((await readJson(noPluginsRes)).error.code).toBe("no_plugins");

    const unconfiguredCalls = recordingFetch(() => textRes("unexpected"));
    const unconfigured = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "Matrix", matchTitle: "Matrix" },
      { env: emptyEnv(), fetchImpl: unconfiguredCalls.fetchImpl },
    );
    expect(unconfigured.status).toBe(503);
    expect((await readJson(unconfigured)).error.code).toBe("qbt_not_configured");
    expect(unconfiguredCalls.calls.length).toBe(0);

    const upstream = searchServer({ startStatus: 500 });
    const upstreamRes = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "Matrix", matchTitle: "Matrix" },
      { fetchImpl: upstream.fetchImpl },
    );
    expect(upstreamRes.status).toBe(502);
    expect((await readJson(upstreamRes)).error.code).toBe("qbt_error");
  });

  test("POST /api/qbt/search validates input before fetching", async () => {
    const { calls, fetchImpl } = recordingFetch(() => textRes("unexpected"));
    for (const bad of [
      {},
      { query: "", matchTitle: "Matrix" },
      { query: "Matrix" },
      { query: "Matrix", matchTitle: "" },
      { query: 123, matchTitle: "Matrix" },
      { query: "Matrix", matchTitle: "Matrix", year: "abcd" },
      { query: "Matrix", matchTitle: "Matrix", season: -1 },
      { query: "Matrix", matchTitle: "Matrix", season: "first" },
    ]) {
      const res = await callQbtRoute("POST", "/api/qbt/search", bad, { fetchImpl });
      expect(res.status).toBe(400);
      expect((await readJson(res)).error.code).toBe("validation_error");
    }
    expect(calls.length).toBe(0);
  });

  test("POST /api/qbt/search authenticates with cookie login when only username/password exist", async () => {
    const clock = fakeClock();
    const base = searchServer({ statuses: ["Stopped"] });
    const calls: RecordedCall[] = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(raw);
      const headers = new Headers(init?.headers);
      let body: string | null = null;
      if (init?.body !== undefined && init?.body !== null) {
        body =
          typeof init.body === "string"
            ? init.body
            : await new Response(init.body).text();
      }
      const call: RecordedCall = {
        url,
        method: (init?.method ?? "GET").toUpperCase(),
        headers,
        body,
      };
      calls.push(call);
      if (url.pathname === "/api/v2/auth/login") {
        return textRes("Ok.", 200, {
          "set-cookie": "QBT_SID_8081=sess_route; HttpOnly; path=/",
        });
      }
      return await base.fetchImpl(input, init);
    };
    const res = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      { query: "Matrix", matchTitle: "Matrix" },
      {
        env: emptyEnv({
          QBT_URL: "http://127.0.0.1:8081",
          QBT_USERNAME: "admin",
          QBT_PASSWORD: "secret-password",
        }),
        fetchImpl,
        searchTimeoutMs: 2000,
        pollIntervalMs: 500,
        sleep: clock.sleep,
        now: clock.now,
      },
    );
    expect(res.status).toBe(200);
    expect(calls[0]!.url.pathname).toBe("/api/v2/auth/login");
    for (const call of calls.filter((c) => c.url.pathname.startsWith("/api/v2/search/"))) {
      expect(call.headers.get("cookie")).toBe("QBT_SID_8081=sess_route");
      expect(call.headers.get("authorization")).toBeNull();
    }
  });

  test("POST /api/qbt/download uses downloadTorrent then falls back to torrents/add", async () => {
    const known = recordingFetch((call) => {
      if (call.url.pathname === "/api/v2/search/downloadTorrent") return textRes("Ok.");
      return textRes("not found", 404);
    });
    const knownRes = await callQbtRoute(
      "POST",
      "/api/qbt/download",
      { fileUrl: "https://site.example/file.torrent", pluginName: "SiteOne" },
      { fetchImpl: known.fetchImpl },
    );
    expect(knownRes.status).toBe(200);
    const knownBody = await readJson(knownRes);
    expect(knownBody.ok).toBe(true);
    expect(knownBody.via).toBe("downloadTorrent");
    expect(known.calls.length).toBe(1);

    const fallback = recordingFetch((call) => {
      if (call.url.pathname === "/api/v2/torrents/add") return textRes("Ok.");
      return textRes("not found", 404);
    });
    const fallbackRes = await callQbtRoute(
      "POST",
      "/api/qbt/download",
      { fileUrl: "magnet:?xt=urn:btih:abc&dn=Matrix" },
      { fetchImpl: fallback.fetchImpl },
    );
    expect(fallbackRes.status).toBe(200);
    expect((await readJson(fallbackRes)).via).toBe("torrents_add");
    expect(fallback.calls[0]!.url.pathname).toBe("/api/v2/torrents/add");

    const bad = await callQbtRoute(
      "POST",
      "/api/qbt/download",
      { fileUrl: "javascript:alert(1)" },
      { fetchImpl: recordingFetch(() => textRes("nope")).fetchImpl },
    );
    expect(bad.status).toBe(400);
    expect((await readJson(bad)).error.code).toBe("validation_error");
  });

  test("GET /api/qbt/torrents returns normalized torrents and transfer info", async () => {
    const { fetchImpl } = recordingFetch((call) => {
      if (call.url.pathname === "/api/v2/torrents/info") {
        return jsonRes([
          {
            hash: "abc123",
            name: "The Matrix 1999",
            state: "downloading",
            progress: 0.42,
            size: 123456,
            num_seeds: 12,
            num_leechs: 3,
            dlspeed: 2048,
            upspeed: 512,
            eta: 300,
          },
        ]);
      }
      if (call.url.pathname === "/api/v2/transfer/info") {
        return jsonRes({
          dl_info_speed: 12000,
          up_info_speed: 3000,
          free_space_on_disk: 987654321,
        });
      }
      return textRes("not found", 404);
    });
    const res = await callQbtRoute("GET", "/api/qbt/torrents", undefined, { fetchImpl });
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.torrents).toEqual([
      {
        hash: "abc123",
        name: "The Matrix 1999",
        state: "downloading",
        progress: 0.42,
        size: 123456,
        seeds: 12,
        peers: 3,
        dlspeed: 2048,
        upspeed: 512,
        eta: 300,
        ratio: 0,
        savePath: "",
        magnetUri: "",
        addedOn: null,
        tracker: "",
      },
    ]);
    expect(body.transfer).toEqual({
      downloadSpeed: 12000,
      uploadSpeed: 3000,
      freeSpace: 987654321,
      altSpeedEnabled: false,
    });
  });

  test("POST /api/qbt/torrents/:hash/:action pauses and resumes", async () => {
    const { calls, fetchImpl } = recordingFetch((call) => {
      if (call.url.pathname === "/api/v2/torrents/stop" || call.url.pathname === "/api/v2/torrents/start") {
        return textRes("Ok.");
      }
      return textRes("not found", 404);
    });
    const pause = await callQbtRoute(
      "POST",
      "/api/qbt/torrents/abc123/pause",
      undefined,
      { fetchImpl },
    );
    expect(pause.status).toBe(200);
    expect((await readJson(pause)).action).toBe("pause");
    expect(calls[0]!.url.pathname).toBe("/api/v2/torrents/stop");
    expect(formOf(calls[0]!).get("hashes")).toBe("abc123");

    const resume = await callQbtRoute(
      "POST",
      "/api/qbt/torrents/abc123/resume",
      undefined,
      { fetchImpl },
    );
    expect(resume.status).toBe(200);
    expect(calls[1]!.url.pathname).toBe("/api/v2/torrents/start");
    expect(formOf(calls[1]!).get("hashes")).toBe("abc123");

    const badAction = await callQbtRoute(
      "POST",
      "/api/qbt/torrents/abc123/unknown",
      undefined,
      { fetchImpl },
    );
    expect(badAction.status).toBe(400);
    expect((await readJson(badAction)).error.code).toBe("validation_error");

    const badHash = await callQbtRoute(
      "POST",
      "/api/qbt/torrents/bad%20hash/pause",
      undefined,
      { fetchImpl },
    );
    expect(badHash.status).toBe(400);
  });

  test("GET /api/qbt/plugins and POST /api/qbt/plugins/install", async () => {
    const { calls, fetchImpl } = recordingFetch((call) => {
      if (call.url.pathname === "/api/v2/search/plugins") {
        return jsonRes([
          {
            name: "1337x",
            enabled: true,
            url: "https://1337x.example",
            categories: [{ id: "1" }, { id: "2" }],
          },
          { name: "off", enabled: false },
        ]);
      }
      if (call.url.pathname === "/api/v2/search/installPlugin") {
        return textRes("Ok.");
      }
      return textRes("not found", 404);
    });
    const list = await callQbtRoute("GET", "/api/qbt/plugins", undefined, { fetchImpl });
    expect(list.status).toBe(200);
    const listBody = await readJson(list);
    expect(listBody.plugins).toEqual([
      {
        name: "1337x",
        enabled: true,
        url: "https://1337x.example",
        categoryCount: 2,
        fullName: "",
      },
      { name: "off", enabled: false, url: "", categoryCount: 0, fullName: "" },
    ]);
    expect(listBody.enabled).toBe(1);
    expect(listBody.total).toBe(2);

    const install = await callQbtRoute(
      "POST",
      "/api/qbt/plugins/install",
      { url: "https://1337x.example/plugin.py" },
      { fetchImpl },
    );
    expect(install.status).toBe(200);
    const installCall = calls.find(
      (c) => c.url.pathname === "/api/v2/search/installPlugin",
    )!;
    expect(installCall.method).toBe("POST");
    expect(formOf(installCall).get("sources")).toBe("https://1337x.example/plugin.py");

    for (const bad of [{}, { url: "" }, { url: "ftp://example.com/p.py" }, { url: 42 }]) {
      const res = await callQbtRoute("POST", "/api/qbt/plugins/install", bad, {
        fetchImpl,
      });
      expect(res.status).toBe(400);
      expect((await readJson(res)).error.code).toBe("validation_error");
    }
  });

  test("unknown qbt routes and wrong methods return JSON errors", async () => {
    const { fetchImpl } = recordingFetch(() => textRes("unexpected"));
    const unknown = await callQbtRoute("GET", "/api/qbt/nope", undefined, { fetchImpl });
    expect(unknown.status).toBe(404);
    expect((await readJson(unknown)).error.code).toBe("not_found");

    const wrongMethod = await callQbtRoute("GET", "/api/qbt/search", undefined, {
      fetchImpl,
    });
    expect(wrongMethod.status).toBe(405);
    expect((await readJson(wrongMethod)).error.code).toBe("method_not_allowed");

    const wrongMethod2 = await callQbtRoute("POST", "/api/qbt/plugins", undefined, {
      fetchImpl,
    });
    expect(wrongMethod2.status).toBe(405);

    const badJson = await callQbtRoute(
      "POST",
      "/api/qbt/search",
      undefined,
      { fetchImpl },
    );
    expect(badJson.status).toBe(400);
    expect((await readJson(badJson)).error.code).toBe("validation_error");
  });
});
