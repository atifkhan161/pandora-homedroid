import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleRequest } from "../../server/app.ts";
import { guardBaseUrl, type FetchLike } from "../../server/lib/http.ts";
import {
  DEFAULT_QBT_URL,
  ENV_NAMES,
  FIELD_NAMES,
  loadSettings,
  maskedView,
  resolveField,
  resolveSettings,
  saveSettings,
  settingsPath,
  type Settings,
  type SettingsPatch,
} from "../../server/lib/settings.ts";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const publicDir = path.join(repoRoot, "public");

function isInside(parent: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function makeTempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "pandora-settings-"));
}

function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

const secretArb = fc.stringMatching(/^[A-Za-z0-9_-]{8,32}$/);
const optionalValueArb = fc.option(
  fc.stringMatching(/^[A-Za-z0-9_-]{1,24}$/),
  { nil: undefined },
);

function buildSettings(input: Record<string, string | undefined>): Settings {
  const out: Settings = {};
  for (const field of FIELD_NAMES) {
    const value = input[field];
    if (value !== undefined && value !== "") out[field] = value;
  }
  return out;
}

function makeJsonRequest(
  method: string,
  pathname: string,
  body?: unknown,
): Request {
  return new Request(`http://localhost${pathname}`, {
    method,
    headers:
      body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function readJsonBody(res: Response): Promise<any> {
  return (await res.json()) as any;
}

function callsRecorder() {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fakeFetch: FetchLike = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    calls.push({ url, init });
    return new Response("{}", { status: 200 });
  };
  return { calls, fakeFetch };
}

// ---------- CP5 — secret masking (R2.3) ----------

describe("CP5 — secret masking (R2.3)", () => {
  test("CP5/R2.3: masked view never contains raw secret values", () => {
    fc.assert(
      fc.property(secretArb, secretArb, secretArb, (tmdb, apiKey, password) => {
        const dir = makeTempDir();
        try {
          const env = { PANDORA_DATA_DIR: dir };
          saveSettings(
            {
              tmdbCredential: tmdb,
              qbtApiKey: apiKey,
              qbtPassword: password,
              qbtUsername: "admin",
              qbtUrl: "http://127.0.0.1:8081",
            },
            { env },
          );
          const view = maskedView({ env });
          const serialized = JSON.stringify(view);
          expect(serialized).not.toContain(tmdb);
          expect(serialized).not.toContain(apiKey);
          expect(serialized).not.toContain(password);
          for (const field of [
            "tmdbCredential",
            "qbtApiKey",
            "qbtPassword",
          ] as const) {
            const f = view.fields[field];
            expect(f.configured).toBe(true);
            expect(f.source).toBe("saved");
            expect(f.hint).toBeDefined();
            expect(f.hint!.startsWith("••••")).toBe(true);
          }
        } finally {
          removeDir(dir);
        }
      }),
      { numRuns: 25 },
    );
  });

  test("CP5/R2.3: GET /api/settings masks saved and env secrets", async () => {
    const dir = makeTempDir();
    try {
      const env = {
        PANDORA_DATA_DIR: dir,
        TMDB_API_KEY: "env-tmdb-secret-abcd",
        QBT_PASSWORD: "env-qbt-secret-wxyz",
      };
      const saved = await handleRequest(makeJsonRequest("PUT", "/api/settings", {
        tmdbCredential: "saved-tmdb-secret-1234",
        qbtApiKey: "saved-qbt-secret-5678",
      }), { publicDir, env });
      expect(saved.status).toBe(200);

      const res = await handleRequest(makeJsonRequest("GET", "/api/settings"), {
        publicDir,
        env,
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      for (const raw of [
        "saved-tmdb-secret-1234",
        "saved-qbt-secret-5678",
        "env-tmdb-secret-abcd",
        "env-qbt-secret-wxyz",
      ]) {
        expect(text).not.toContain(raw);
      }
      const body = JSON.parse(text);
      expect(body.fields.tmdbCredential.source).toBe("saved");
      expect(body.fields.qbtApiKey.source).toBe("saved");
      expect(body.fields.qbtPassword.source).toBe("env");
      expect(body.fields.qbtPassword.hint.startsWith("••••")).toBe(true);
      expect(body.defaults.qbtUrl).toBe(DEFAULT_QBT_URL);
      expect(body.fields.tmdbCredential.hint).toContain("••••");
    } finally {
      removeDir(dir);
    }
  });
});

// ---------- CP6 — resolution precedence (R2.2) ----------

describe("CP6 — resolution precedence (R2.2)", () => {
  test("CP6/R2.2: saved → env → none and reported source matches", () => {
    fc.assert(
      fc.property(
        fc.record({
          tmdbCredential: optionalValueArb,
          qbtUrl: optionalValueArb,
          qbtApiKey: optionalValueArb,
          qbtUsername: optionalValueArb,
          qbtPassword: optionalValueArb,
        }),
        fc.record({
          TMDB_API_KEY: optionalValueArb,
          QBT_URL: optionalValueArb,
          QBT_API_KEY: optionalValueArb,
          QBT_USERNAME: optionalValueArb,
          QBT_PASSWORD: optionalValueArb,
        }),
        (saved, env) => {
          for (const field of FIELD_NAMES) {
            const resolved = resolveField(field, saved, env);
            const savedValue = saved[field];
            const envValue = (
              env as Record<string, string | undefined>
            )[ENV_NAMES[field]];
            if (savedValue !== undefined && savedValue !== "") {
              expect(resolved.source).toBe("saved");
              expect(resolved.value).toBe(savedValue);
            } else if (envValue !== undefined && envValue !== "") {
              expect(resolved.source).toBe("env");
              expect(resolved.value).toBe(envValue);
            } else {
              expect(resolved.source).toBe("none");
              expect(resolved.value).toBeUndefined();
            }
          }
        },
      ),
    );
  });

  test("CP6/R2.2: resolveSettings falls back to env and default qbt URL", () => {
    const env = {
      TMDB_API_KEY: "env-tmdb-123456",
      QBT_API_KEY: "env-qbt-123456",
    };
    const resolved = resolveSettings({ env: { ...env, PANDORA_DATA_DIR: "/nonexistent/pandora-dir" } });
    expect(resolved.tmdbCredential).toBe("env-tmdb-123456");
    expect(resolved.qbtApiKey).toBe("env-qbt-123456");
    expect(resolved.qbtUrl).toBe(DEFAULT_QBT_URL);
  });
});

// ---------- CP7 — save semantics (R2.4) ----------

describe("CP7 — save semantics (R2.4)", () => {
  test("CP7/R2.4: empty secret keeps, clear removes, save is idempotent", () => {
    const urlArb = fc.option(
      fc.constantFrom("http://127.0.0.1:8081", "https://example.com/qbt"),
      { nil: undefined },
    );
    fc.assert(
      fc.property(
        fc.record({
          tmdbCredential: optionalValueArb,
          qbtUrl: urlArb,
          qbtApiKey: optionalValueArb,
          qbtUsername: optionalValueArb,
          qbtPassword: optionalValueArb,
        }),
        (initial) => {
          const dir = makeTempDir();
          try {
            const env = { PANDORA_DATA_DIR: dir };
            const patch: SettingsPatch = buildSettings(initial);
            saveSettings(patch, { env });
            const file = settingsPath(env);
            const first = readFileSync(file, "utf8");
            saveSettings(patch, { env });
            const second = readFileSync(file, "utf8");
            expect(second).toBe(first);
            const before = loadSettings({ env });

            saveSettings(
              {
                tmdbCredential: "",
                qbtApiKey: "",
                qbtPassword: "",
                qbtUrl: "",
              },
              { env },
            );
            expect(loadSettings({ env })).toEqual(before);

            const envWithPassword = { ...env, QBT_PASSWORD: "env-password-9999" };
            saveSettings(
              { clear: { qbtPassword: true } },
              { env: envWithPassword },
            );
            const afterClear = loadSettings({ env });
            expect(afterClear.qbtPassword).toBeUndefined();
            expect(
              resolveField("qbtPassword", afterClear, envWithPassword),
            ).toEqual({ source: "env", value: "env-password-9999" });

            saveSettings(
              { clear: { qbtPassword: true, qbtUsername: true } },
              { env },
            );
            const afterSecondClear = loadSettings({ env });
            expect(
              resolveField("qbtPassword", afterSecondClear, env).source,
            ).toBe("none");
            expect(
              resolveField("qbtUsername", afterSecondClear, env).source,
            ).toBe("none");
          } finally {
            removeDir(dir);
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});

// ---------- CP8 — storage location & permissions (R2.1) ----------

describe("CP8 — storage location & permissions (R2.1)", () => {
  test("CP8/R2.1: settings path always resolves outside repo checkout", () => {
    const dirArb = fc.option(
      fc.constantFrom(
        "/tmp/pandora-data",
        "data",
        "relative/dir",
        path.join(repoRoot, "data"),
        repoRoot,
        os.homedir(),
      ),
      { nil: undefined },
    );
    fc.assert(
      fc.property(dirArb, (dirInput) => {
        const env: Record<string, string | undefined> =
          dirInput === undefined ? {} : { PANDORA_DATA_DIR: dirInput };
        const resolved = settingsPath(env);
        expect(path.isAbsolute(resolved)).toBe(true);
        expect(isInside(repoRoot, resolved)).toBe(false);
        if (dirInput !== undefined && path.isAbsolute(dirInput)) {
          const candidate = path.resolve(dirInput, "settings.json");
          if (!isInside(repoRoot, candidate)) {
            expect(resolved).toBe(candidate);
          }
        }
      }),
    );
  });

  test("CP8/R2.1: saved settings file has mode 0600", () => {
    const dir = makeTempDir();
    try {
      const nested = path.join(dir, "nested", "config");
      const env = { PANDORA_DATA_DIR: nested };
      const file = settingsPath(env);
      expect(isInside(repoRoot, file)).toBe(false);

      saveSettings({ tmdbCredential: "secret-token-1234" }, { env });
      expect(statSync(file).mode & 0o777).toBe(0o600);

      saveSettings({ tmdbCredential: "another-token-5678" }, { env });
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(loadSettings({ env }).tmdbCredential).toBe("another-token-5678");
    } finally {
      removeDir(dir);
    }
  });
});

// ---------- CP16 (URL input) — R2.6 ----------

describe("CP16 — URL input (R2.6)", () => {
  test("CP16/R2.6: accepts only http(s) and strips credentials", () => {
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
        const normalized = guardBaseUrl(raw);
        const parsed = new URL(normalized);
        expect(["http:", "https:"]).toContain(parsed.protocol);
        expect(parsed.username).toBe("");
        expect(parsed.password).toBe("");
        expect(normalized).not.toContain("@");
        expect(normalized.endsWith("/")).toBe(false);
      }),
    );

    for (const bad of [
      "ftp://example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "not a url",
      "",
      "   ",
      "192.168.1.5:8081",
    ]) {
      expect(() => guardBaseUrl(bad)).toThrow();
    }
    expect(guardBaseUrl("http://user:pass@example.com:8081/")).toBe(
      "http://example.com:8081",
    );
    expect(guardBaseUrl(" https://example.com/qbt/ ")).toBe(
      "https://example.com/qbt",
    );
  });
});

// ---------- Routes: PUT/GET /api/settings, POST /api/settings/test ----------

describe("Settings routes", () => {
  test("PUT /api/settings validates URL, strips credentials, keeps/clears secrets", async () => {
    const dir = makeTempDir();
    try {
      const env = { PANDORA_DATA_DIR: dir, QBT_PASSWORD: "env-password-9999" };
      const res = await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          tmdbCredential: "saved-tmdb-secret-1234",
          qbtApiKey: "saved-qbt-secret-5678",
          qbtUsername: "admin",
          qbtPassword: "saved-password-4321",
          qbtUrl: "http://user:pass@example.com:8081/",
        }),
        { publicDir, env },
      );
      expect(res.status).toBe(200);
      const body = await readJsonBody(res);
      expect(body.fields.qbtUrl.hint).toBe("http://example.com:8081");
      expect(body.fields.tmdbCredential.source).toBe("saved");
      expect(JSON.stringify(body)).not.toContain("saved-tmdb-secret-1234");
      expect(JSON.stringify(body)).not.toContain("saved-qbt-secret-5678");
      expect(JSON.stringify(body)).not.toContain("saved-password-4321");

      // empty secret keeps existing
      const keep = await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          tmdbCredential: "",
          qbtApiKey: "",
        }),
        { publicDir, env },
      );
      expect(keep.status).toBe(200);
      const kept = await readJsonBody(keep);
      expect(kept.fields.tmdbCredential.source).toBe("saved");
      expect(kept.fields.qbtApiKey.source).toBe("saved");
      expect(loadSettings({ env }).tmdbCredential).toBe("saved-tmdb-secret-1234");

      // clear flag removes saved secret so env applies again
      const cleared = await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          clear: { qbtPassword: true },
        }),
        { publicDir, env },
      );
      expect(cleared.status).toBe(200);
      const clearedBody = await readJsonBody(cleared);
      expect(clearedBody.fields.qbtPassword.source).toBe("env");
      expect(JSON.stringify(clearedBody)).not.toContain("env-password-9999");

      // invalid URL rejected and existing value untouched
      const bad = await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          qbtUrl: "ftp://example.com",
        }),
        { publicDir, env },
      );
      expect(bad.status).toBe(400);
      const badBody = await readJsonBody(bad);
      expect(badBody.error.code).toBe("validation_error");
      expect(loadSettings({ env }).qbtUrl).toBe("http://example.com:8081");

      // invalid JSON rejected
      const badJson = await handleRequest(
        new Request("http://localhost/api/settings", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: "{not json",
        }),
        { publicDir, env },
      );
      expect(badJson.status).toBe(400);
      expect((await readJsonBody(badJson)).error.code).toBe("validation_error");

      // malformed patch field rejected
      const badField = await handleRequest(
        makeJsonRequest("PUT", "/api/settings", { tmdbCredential: 123 }),
        { publicDir, env },
      );
      expect(badField.status).toBe(400);
    } finally {
      removeDir(dir);
    }
  });

  test("POST /api/settings/test tmdb: v3 api_key auth and v4 Bearer auth", async () => {
    const dir = makeTempDir();
    try {
      const env = { PANDORA_DATA_DIR: dir };
      await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          tmdbCredential: "v3-api-key-123456",
        }),
        { publicDir, env },
      );
      const v3 = callsRecorder();
      const v3Fetch: FetchLike = async (input, init) => {
        v3.calls.push({
          url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
          init,
        });
        return new Response(
          JSON.stringify({ images: { secure_base_url: "https://image.tmdb.org/t/p/" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      };
      const res = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        { publicDir, env, fetchImpl: v3Fetch },
      );
      expect(res.status).toBe(200);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(true);
      expect(body.service).toBe("tmdb");
      expect(Array.isArray(body.diagnostics)).toBe(true);
      expect(v3.calls.length).toBe(1);
      const callUrl = new URL(v3.calls[0]!.url);
      expect(callUrl.origin + callUrl.pathname).toBe(
        "https://api.themoviedb.org/3/configuration",
      );
      expect(callUrl.searchParams.get("api_key")).toBe("v3-api-key-123456");
      const headers = new Headers(v3.calls[0]!.init?.headers);
      expect(headers.get("authorization")).toBeNull();

      await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          tmdbCredential: "eyJhbGciOiJIUzI1NiJ9.abc.def",
        }),
        { publicDir, env },
      );
      const v4 = callsRecorder();
      const v4Fetch: FetchLike = async (input, init) => {
        v4.calls.push({
          url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
          init,
        });
        return new Response(JSON.stringify({}), { status: 200 });
      };
      const v4Res = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        { publicDir, env, fetchImpl: v4Fetch },
      );
      expect(v4Res.status).toBe(200);
      const v4Url = new URL(v4.calls[0]!.url);
      expect(v4Url.searchParams.has("api_key")).toBe(false);
      expect(new Headers(v4.calls[0]!.init?.headers).get("authorization")).toBe(
        "Bearer eyJhbGciOiJIUzI1NiJ9.abc.def",
      );
    } finally {
      removeDir(dir);
    }
  });

  test("POST /api/settings/test tmdb error states", async () => {
    const dir = makeTempDir();
    try {
      const env = { PANDORA_DATA_DIR: dir };
      const missing = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        { publicDir, env, fetchImpl: callsRecorder().fakeFetch },
      );
      expect(missing.status).toBe(503);
      expect((await readJsonBody(missing)).error.code).toBe("tmdb_not_configured");

      // env fallback value is used
      const envAuthCalls = callsRecorder();
      const envRes = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        {
          publicDir,
          env: { ...env, TMDB_API_KEY: "env-key-abcdef" },
          fetchImpl: envAuthCalls.fakeFetch,
        },
      );
      expect(envRes.status).toBe(200);
      expect(new URL(envAuthCalls.calls[0]!.url).searchParams.get("api_key")).toBe(
        "env-key-abcdef",
      );

      await handleRequest(
        makeJsonRequest("PUT", "/api/settings", { tmdbCredential: "bad-key-1234" }),
        { publicDir, env },
      );
      const unauthorized = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        {
          publicDir,
          env,
          fetchImpl: async () => new Response("{}", { status: 401 }),
        },
      );
      expect(unauthorized.status).toBe(401);
      const unauthBody = await readJsonBody(unauthorized);
      expect(unauthBody.error.code).toBe("tmdb_auth_failed");
      expect(JSON.stringify(unauthBody)).not.toContain("bad-key-1234");

      const fastRetry = {
        retryBaseDelayMs: 0,
        sleep: async () => {},
        random: () => 0,
      };
      const unreachable = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        {
          publicDir,
          env,
          fetchImpl: async () => {
            throw new TypeError("fetch failed");
          },
          tmdbRetry: fastRetry,
        },
      );
      expect(unreachable.status).toBe(502);
      expect((await readJsonBody(unreachable)).error.code).toBe("tmdb_unreachable");

      const upstreamError = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        {
          publicDir,
          env,
          fetchImpl: async () => new Response("nope", { status: 500 }),
          tmdbRetry: fastRetry,
        },
      );
      expect(upstreamError.status).toBe(502);
      expect((await readJsonBody(upstreamError)).error.code).toBe("tmdb_error");

      const badService = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "other" }),
        { publicDir, env },
      );
      expect(badService.status).toBe(400);
      expect((await readJsonBody(badService)).error.code).toBe("validation_error");
    } finally {
      removeDir(dir);
    }
  });

  test("POST /api/settings/test tmdb retries transient 403/5xx and never reports HTML 403 as auth failure", async () => {
    const dir = makeTempDir();
    try {
      const env = {
        PANDORA_DATA_DIR: dir,
        TMDB_API_KEY: "valid-key-1234",
      };
      const fastRetry = {
        retryBaseDelayMs: 0,
        sleep: async () => {},
        random: () => 0,
      };
      let calls = 0;
      const recovered = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        {
          publicDir,
          env,
          fetchImpl: async () => {
            calls += 1;
            if (calls === 1) {
              return new Response("<html>403 ERROR</html>", {
                status: 403,
                headers: { "content-type": "text/html" },
              });
            }
            return new Response(JSON.stringify({ images: {} }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
          tmdbRetry: fastRetry,
        },
      );
      expect(recovered.status).toBe(200);
      expect(calls).toBe(2);

      let blockedCalls = 0;
      const blocked = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "tmdb" }),
        {
          publicDir,
          env,
          fetchImpl: async () => {
            blockedCalls += 1;
            return new Response(
              "<html>403 ERROR The request could not be satisfied.</html>",
              { status: 403, headers: { "content-type": "text/html" } },
            );
          },
          tmdbRetry: fastRetry,
        },
      );
      expect(blocked.status).toBe(502);
      const blockedBody = await readJsonBody(blocked);
      expect(blockedBody.error.code).toBe("tmdb_error");
      expect(blockedBody.error.code).not.toBe("tmdb_auth_failed");
      expect(blockedCalls).toBe(3);
    } finally {
      removeDir(dir);
    }
  });

  test("POST /api/settings/test qbt: API key auth, diagnostics, and plugin hint", async () => {
    const dir = makeTempDir();
    try {
      const env = { PANDORA_DATA_DIR: dir };
      await handleRequest(
        makeJsonRequest("PUT", "/api/settings", { qbtApiKey: "qbt-api-key-123456" }),
        { publicDir, env },
      );
      const calls: { url: string; init?: RequestInit }[] = [];
      const fakeFetch: FetchLike = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        calls.push({ url, init });
        if (url.endsWith("/api/v2/app/version")) {
          return new Response("v5.0.4", { status: 200 });
        }
        if (url.endsWith("/api/v2/search/plugins")) {
          return new Response(
            JSON.stringify([
              { name: "plugin-a", enabled: true },
              { name: "plugin-b", enabled: false },
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      };
      const res = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
        { publicDir, env, fetchImpl: fakeFetch },
      );
      expect(res.status).toBe(200);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(true);
      expect(body.service).toBe("qbt");
      expect(body.version).toBe("v5.0.4");
      expect(body.plugins).toEqual({ total: 2, enabled: 1 });
      expect(body.searchReady).toBe(true);
      expect(Array.isArray(body.diagnostics)).toBe(true);
      expect(calls.length).toBe(2);
      for (const call of calls) {
        expect(call.url.startsWith(DEFAULT_QBT_URL)).toBe(true);
        expect(new Headers(call.init?.headers).get("authorization")).toBe(
          "Bearer qbt-api-key-123456",
        );
      }

      // no enabled plugins → actionable Python/search hint, still ok
      const noPlugins = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
        {
          publicDir,
          env,
          fetchImpl: async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            if (url.endsWith("/api/v2/app/version")) return new Response("v5.0.4", { status: 200 });
            return new Response(JSON.stringify([{ name: "a", enabled: false }]), { status: 200 });
          },
        },
      );
      expect(noPlugins.status).toBe(200);
      const noPluginsBody = await readJsonBody(noPlugins);
      expect(noPluginsBody.searchReady).toBe(false);
      expect(noPluginsBody.plugins).toEqual({ total: 1, enabled: 0 });
      expect(noPluginsBody.diagnostics.join(" ")).toContain("Python");
    } finally {
      removeDir(dir);
    }
  });

  test("POST /api/settings/test qbt: cookie login and error states", async () => {
    const dir = makeTempDir();
    try {
      const env = { PANDORA_DATA_DIR: dir };
      await handleRequest(
        makeJsonRequest("PUT", "/api/settings", {
          qbtUsername: "admin",
          qbtPassword: "qbt-password-abc123",
          qbtUrl: "http://127.0.0.1:8081",
        }),
        { publicDir, env },
      );
      const calls: { url: string; method?: string; headers: Headers; body?: string }[] = [];
      const loginFetch: FetchLike = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        let bodyText: string | undefined;
        if (init?.body !== undefined && init.body !== null) {
          bodyText = typeof init.body === "string" ? init.body : await new Response(init.body).text();
        }
        calls.push({ url, method: init?.method, headers, body: bodyText });
        if (url.endsWith("/api/v2/auth/login")) {
          return new Response("Ok.", {
            status: 200,
            headers: { "set-cookie": "QBT_SID_8081=abc123; HttpOnly; path=/" },
          });
        }
        if (url.endsWith("/api/v2/app/version")) return new Response("v5.0.4", { status: 200 });
        if (url.endsWith("/api/v2/search/plugins")) {
          return new Response(JSON.stringify([{ name: "p", enabled: true }]), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      };
      const res = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
        { publicDir, env, fetchImpl: loginFetch },
      );
      expect(res.status).toBe(200);
      const loginCall = calls.find((c) => c.url.endsWith("/api/v2/auth/login"));
      expect(loginCall).toBeDefined();
      expect(loginCall!.method).toBe("POST");
      expect(loginCall!.body).toContain("username=admin");
      expect(loginCall!.body).toContain("password=qbt-password-abc123");
      for (const call of calls.filter((c) => !c.url.endsWith("/api/v2/auth/login"))) {
        expect(call.headers.get("cookie")).toContain("QBT_SID_8081=abc123");
        expect(call.headers.get("authorization")).toBeNull();
      }

      // missing credentials
      const dir2 = makeTempDir();
      try {
        const env2 = { PANDORA_DATA_DIR: dir2 };
        const missing = await handleRequest(
          makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
          { publicDir, env: env2, fetchImpl: callsRecorder().fakeFetch },
        );
        expect(missing.status).toBe(503);
        expect((await readJsonBody(missing)).error.code).toBe("qbt_not_configured");
      } finally {
        removeDir(dir2);
      }

      // login fails with 200 "Fails."
      const failedLogin = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
        {
          publicDir,
          env,
          fetchImpl: async () => new Response("Fails.", { status: 200 }),
        },
      );
      expect(failedLogin.status).toBe(401);
      expect((await readJsonBody(failedLogin)).error.code).toBe("qbt_auth_failed");

      // unreachable
      const unreachable = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
        {
          publicDir,
          env,
          fetchImpl: async () => {
            throw new TypeError("fetch failed");
          },
        },
      );
      expect(unreachable.status).toBe(502);
      expect((await readJsonBody(unreachable)).error.code).toBe("qbt_unreachable");

      // error status on version
      const versionError = await handleRequest(
        makeJsonRequest("POST", "/api/settings/test", { service: "qbt" }),
        {
          publicDir,
          env: { PANDORA_DATA_DIR: dir, QBT_API_KEY: "qbt-api-key-123456" },
          fetchImpl: async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            if (url.endsWith("/api/v2/app/version")) return new Response("boom", { status: 500 });
            return new Response("[]", { status: 200 });
          },
        },
      );
      expect(versionError.status).toBe(502);
      expect((await readJsonBody(versionError)).error.code).toBe("qbt_error");
    } finally {
      removeDir(dir);
    }
  });
});
