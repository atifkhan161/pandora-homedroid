import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  handleRequest,
  resolveServerConfig,
  resolveStaticPath,
} from "../../server/app.ts";

const publicDir = fileURLToPath(new URL("../../public/", import.meta.url));

function isInside(parent: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

describe("CP1 — static path containment (R1.6)", () => {
  test("CP1/R1.6: arbitrary paths never resolve outside publicDir", () => {
    const pathArb = fc.oneof(
      fc.string(),
      fc
        .array(
          fc.constantFrom(
            "a",
            "b",
            "..",
            ".",
            "%2e",
            "%2e%2e",
            "%2f",
            "%5c",
            "\\",
            "..%2f",
            "\0",
            "%00",
            "index.html",
            "foo bar",
            "é",
          ),
          { minLength: 1, maxLength: 8 },
        )
        .map((parts) => `/${parts.join("/")}`),
    );

    fc.assert(
      fc.property(pathArb, (p) => {
        const result = resolveStaticPath(publicDir, p);
        if (result !== null) {
          expect(isInside(publicDir, result)).toBe(true);
        }
      }),
    );
  });

  test("CP1/R1.6: traversal sequences, null bytes and backslashes are rejected", () => {
    const safeSegment = fc.constantFrom("a", "movies", "index.html", "x_y-z");
    const traversalArb = fc
      .tuple(
        fc.array(safeSegment, { minLength: 0, maxLength: 4 }),
        fc.constantFrom("..", "%2e%2e", ".%2e", "%2e."),
        fc.array(safeSegment, { minLength: 0, maxLength: 4 }),
      )
      .map(([before, evil, after]) => `/${[...before, evil, ...after].join("/")}`);

    fc.assert(
      fc.property(traversalArb, (p) => {
        expect(resolveStaticPath(publicDir, p)).toBeNull();
      }),
    );

    for (const bad of [
      "/../etc/passwd",
      "/..%2f..%2fetc/passwd",
      "/%2e%2e/%2e%2e/etc/passwd",
      "/a/../../etc/passwd",
      "/a\0b",
      "/%00",
      "/..\\..\\etc\\passwd",
      "/%5c..%5cetc",
      "..",
      "",
    ]) {
      if (bad === "") continue;
      expect(resolveStaticPath(publicDir, bad)).toBeNull();
    }
  });

  test("CP1/R1.6: normal paths resolve inside publicDir", () => {
    const segmentArb = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,12}$/);
    fc.assert(
      fc.property(
        fc.array(segmentArb, { minLength: 1, maxLength: 5 }),
        (segments) => {
          const result = resolveStaticPath(publicDir, `/${segments.join("/")}`);
          expect(result).not.toBeNull();
          expect(isInside(publicDir, result as string)).toBe(true);
        },
      ),
    );
  });
});

describe("CP2 — server config defaults (R1.2)", () => {
  test("CP2/R1.2: default config is 127.0.0.1:8787", () => {
    expect(resolveServerConfig({})).toEqual({ host: "127.0.0.1", port: 8787 });
  });

  test("CP2/R1.2: valid HOST/PORT are honored and invalid ports fall back", () => {
    const envArb = fc.record({
      HOST: fc.option(fc.string({ maxLength: 30 }), { nil: undefined }),
      PORT: fc.option(fc.oneof(fc.string({ maxLength: 10 }), fc.integer()), {
        nil: undefined,
      }),
    });

    fc.assert(
      fc.property(envArb, (raw) => {
        const env: Record<string, string | undefined> = {};
        if (raw.HOST !== undefined) env.HOST = raw.HOST;
        if (raw.PORT !== undefined) {
          env.PORT = String(raw.PORT);
        }
        const config = resolveServerConfig(env);
        const trimmedHost = raw.HOST?.trim();
        const expectedHost = trimmedHost ? trimmedHost : "127.0.0.1";
        const portString = env.PORT;
        const validPort =
          portString !== undefined &&
          /^\d+$/.test(portString) &&
          Number(portString) >= 1 &&
          Number(portString) <= 65535;
        expect(config.host).toBe(expectedHost);
        expect(config.port).toBe(validPort ? Number(portString) : 8787);
      }),
    );
  });

  test("CP2/R1.2: concrete env values", () => {
    expect(resolveServerConfig({ HOST: "0.0.0.0", PORT: "8790" })).toEqual({
      host: "0.0.0.0",
      port: 8790,
    });
    for (const bad of ["0", "65536", "-1", "abc", "12.5", "", " 80 "]) {
      expect(resolveServerConfig({ PORT: bad }).port).toBe(8787);
    }
    expect(resolveServerConfig({ HOST: "   " }).host).toBe("127.0.0.1");
  });
});

describe("CP3 — API classification (R1.3, R1.7)", () => {
  test("CP3/R1.3: GET /api/health returns 200 {ok:true}", async () => {
    const res = await handleRequest(
      new Request("http://localhost/api/health"),
      { publicDir },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ ok: true });
  });

  test("CP3/R1.7: any unknown /api/* path returns JSON 404", async () => {
    const segmentArb = fc.stringMatching(/^[a-z0-9_-]{1,15}$/);
    const apiPathArb = fc
      .tuple(
        fc.array(segmentArb, { minLength: 0, maxLength: 4 }),
        fc.constantFrom("", "/", "/extra"),
      )
      .map(([segs, tail]) => `/api/${segs.join("/")}${tail}`)
      .filter((p) => p !== "/api/health" && !p.startsWith("/api/health/"));

    await fc.assert(
      fc.asyncProperty(apiPathArb, async (p) => {
        const res = await handleRequest(new Request(`http://localhost${p}`), {
          publicDir,
        });
        expect(res.status).toBe(404);
        expect(res.headers.get("content-type")).toContain("application/json");
        const body = (await res.json()) as { error?: { code?: string; message?: string } };
        expect(typeof body.error?.code).toBe("string");
        expect(typeof body.error?.message).toBe("string");
      }),
      { numRuns: 50 },
    );

    for (const p of ["/api", "/api/", "/api/nope", "/api/tmdb/whatever"]) {
      const res = await handleRequest(new Request(`http://localhost${p}`), {
        publicDir,
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
    }
  });
});

describe("CP4 — SPA fallback (R1.4, R1.5)", () => {
  test("CP4/R1.4: GET / serves index.html as HTML", async () => {
    const res = await handleRequest(new Request("http://localhost/"), {
      publicDir,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const text = await res.text();
    expect(text.toLowerCase()).toContain("<!doctype html>");
    expect(text).toContain("Pandora is running");
  });

  test("CP4/R1.5: extension-less non-API GET paths serve index.html", async () => {
    const segmentArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/);
    const spaPathArb = fc
      .array(segmentArb, { minLength: 1, maxLength: 4 })
      .filter((segs) => segs[0] !== "api")
      .map((segs) => `/${segs.join("/")}`);

    await fc.assert(
      fc.asyncProperty(spaPathArb, async (p) => {
        const res = await handleRequest(new Request(`http://localhost${p}`), {
          publicDir,
        });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/html");
        expect(await res.text()).toContain("Pandora is running");
      }),
      { numRuns: 40 },
    );

    for (const p of ["/movies/popular", "/tv/trending-day", "/search", "/movie/550", "/settings"]) {
      const res = await handleRequest(new Request(`http://localhost${p}`), {
        publicDir,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
    }
  });

  test("R1.6: traversal requests do not serve files outside public/", async () => {
    for (const p of [
      "/%2e%2e%2fpackage.json",
      "/..%2fpackage.json",
      "/%2e%2e%5cpackage.json",
      "/%00",
    ]) {
      const res = await handleRequest(new Request(`http://localhost${p}`), {
        publicDir,
      });
      expect([400, 404]).toContain(res.status);
      expect(await res.text()).not.toContain('"name": "pandora-homedroid"');
    }
  });

  test("R1.x: static files serve with correct content types; missing extension files 404", async () => {
    const css = await handleRequest(
      new Request("http://localhost/css/app.css"),
      { publicDir },
    );
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");

    const js = await handleRequest(
      new Request("http://localhost/js/app.js"),
      { publicDir },
    );
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");

    const missing = await handleRequest(
      new Request("http://localhost/missing.js"),
      { publicDir },
    );
    expect(missing.status).toBe(404);
  });
});
