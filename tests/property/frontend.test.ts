import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { escapeHtml, html, formatBytes, formatRuntime, formatDate, imageUrl, IMAGE_SIZES, MOVIE_FILTERS, TV_FILTERS, MOVIE_FILTER_KEYS, TV_FILTER_KEYS } from "../../public/js/format.js";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { ROUTES, matchRoute } from "../../public/js/router.js";
// @ts-expect-error - plain JS frontend module (no type declarations)
import { TAB_ITEMS } from "../../public/js/components/tab-bar.js";

describe("CP17 — HTML escaping (R5.4)", () => {
  test("CP17/R5.4: escapeHtml escapes < > & \" ' for any string", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const output = escapeHtml(input) as string;
        // No raw markup/attribute-breaking characters survive.
        expect(output).not.toMatch(/[<>"']/);
        // Every ampersand must begin one of the five known entities.
        expect(output.replace(/&(amp|lt|gt|quot|#39);/g, "")).not.toContain("&");
        // Unescaping restores the exact input.
        const decoded = output
          .replace(/&#39;/g, "'")
          .replace(/&quot;/g, '"')
          .replace(/&gt;/g, ">")
          .replace(/&lt;/g, "<")
          .replace(/&amp;/g, "&");
        expect(decoded).toBe(input);
      }),
    );
  });

  test("CP17/R5.4: concrete markup strings are inert", () => {
    expect(escapeHtml(`<script>alert("x") & 'y'</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;",
    );
    expect(escapeHtml("plain text stays plain")).toBe("plain text stays plain");
    expect(escapeHtml("&amp;")).toBe("&amp;amp;");
  });

  test("CP17/R5.4: html template tag escapes interpolated values only", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (attr, body) => {
        const rendered = html`<p title="${attr}">${body}</p>` as string;
        expect(rendered).toBe(
          `<p title="${escapeHtml(attr)}">${escapeHtml(body)}</p>`,
        );
        // Injected values cannot introduce extra tags.
        expect(rendered.startsWith(`<p title="`)).toBe(true);
        expect(rendered.endsWith(`</p>`)).toBe(true);
        const separator = rendered.indexOf(`">`);
        expect(separator).toBeGreaterThanOrEqual(`<p title="`.length);
        const bodyPart = rendered.slice(
          separator + 2,
          rendered.length - `</p>`.length,
        );
        expect(bodyPart).not.toContain("<");
        expect(bodyPart).not.toContain(">");
      }),
    );
  });
});

describe("CP18 — route matching (R5.4)", () => {
  test("CP18/R5.4: declared routes cover the app and expose a pattern + page", () => {
    expect(Array.isArray(ROUTES)).toBe(true);
    const patterns = ROUTES.map((route: { pattern: string }) => route.pattern);
    expect(new Set(patterns).size).toBe(patterns.length);
    for (const p of [
      "/",
      "/movies/:filter",
      "/tv/:filter",
      "/search",
      "/movie/:id",
      "/tv/:id",
      "/torrents",
      "/settings",
    ]) {
      expect(patterns).toContain(p);
    }
    for (const route of ROUTES) {
      expect(typeof route.page).toBe("string");
      expect(route.page.length).toBeGreaterThan(0);
    }
  });

  test("CP18/R5.4: root redirects to the default movies filter", () => {
    const result = matchRoute("/");
    expect(result.page).toBe("movies");
    expect(result.params).toEqual({ filter: "trending-week" });
    expect(result.redirect).toBe("/movies/trending-week");
  });

  test("CP18/R5.4: every movie filter maps to the movies page", () => {
    fc.assert(
      fc.property(fc.constantFrom(...MOVIE_FILTER_KEYS), (filter) => {
        const result = matchRoute(`/movies/${filter}`);
        expect(result.page).toBe("movies");
        expect(result.params).toEqual({ filter });
        expect(result.path).toBe(`/movies/${filter}`);
      }),
    );
  });

  test("CP18/R5.4: every TV filter maps to the tv page", () => {
    fc.assert(
      fc.property(fc.constantFrom(...TV_FILTER_KEYS), (filter) => {
        const result = matchRoute(`/tv/${filter}`);
        expect(result.page).toBe("tv");
        expect(result.params).toEqual({ filter });
      }),
    );
  });

  test("CP18/R5.4: /tv/:filter vs /tv/:id disambiguate", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9_999_999 }).map(String),
        (id) => {
          const detail = matchRoute(`/tv/${id}`);
          expect(detail.page).toBe("tv-detail");
          expect(detail.params).toEqual({ id });
        },
      ),
    );
    fc.assert(
      fc.property(fc.constantFrom(...TV_FILTER_KEYS), (filter) => {
        const list = matchRoute(`/tv/${filter}`);
        expect(list.page).toBe("tv");
        expect(list.params).toEqual({ filter });
      }),
    );
    for (const bad of ["/tv/bogus", "/tv/on-the-airx", "/tv/12abc", "/tv/-1"]) {
      expect(matchRoute(bad).page).toBe("not-found");
    }
  });

  test("CP18/R5.4: movie/TV ids, search, torrents and settings map to pages", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9_999_999 }).map(String),
        (id) => {
          const movie = matchRoute(`/movie/${id}`);
          expect(movie.page).toBe("movie-detail");
          expect(movie.params).toEqual({ id });
          const tv = matchRoute(`/tv/${id}`);
          expect(tv.page).toBe("tv-detail");
          expect(tv.params).toEqual({ id });
        },
      ),
    );
    expect(matchRoute("/search").page).toBe("search");
    expect(matchRoute("/torrents").page).toBe("torrents");
    expect(matchRoute("/settings").page).toBe("settings");
    expect(matchRoute("/search?q=alien").params).toEqual({});
    expect(matchRoute("/movies/popular?page=2").params).toEqual({
      filter: "popular",
    });
    expect(matchRoute("/tv/123/").page).toBe("tv-detail");
  });

  test("CP18/R5.4: unknown paths map to not-found without throwing", () => {
    const unknownArb = fc
      .array(fc.stringMatching(/^[a-z0-9_-]{1,10}$/), { minLength: 1, maxLength: 4 })
      .map((segs) => `/unknown/${segs.join("/")}`);
    fc.assert(
      fc.property(unknownArb, (p) => {
        const result = matchRoute(p);
        expect(result.page).toBe("not-found");
        expect(result.params).toEqual({});
      }),
    );

    for (const bad of [
      "",
      "movies/popular",
      "/movies/not-a-filter",
      "/tv/not-a-filter",
      "/movie/abc",
      "/movie/12abc",
      "/tv/",
      "/movies/",
      "/settings/extra",
      "/%E0%A4%A",
      "/movies/..",
    ]) {
      expect(matchRoute(bad).page).toBe("not-found");
    }

    // Even hostile arbitrary input never throws.
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const result = matchRoute(raw);
        expect(typeof result.page).toBe("string");
        expect(typeof result.params).toBe("object");
      }),
    );
  });
});

describe("CP32 — watchlist route and navigation (R5.2, R5.3)", () => {
  test("CP32/R5.2: /watchlist matches the route table as the watchlist page", () => {
    const result = matchRoute("/watchlist");
    expect(result.page).toBe("watchlist");
    expect(result.params).toEqual({});
    expect(result.path).toBe("/watchlist");
    expect(matchRoute("/watchlist?filter=movie").page).toBe("watchlist");
    expect(matchRoute("/watchlist/extra").page).toBe("not-found");
  });

  test("R5.3: bottom navigation keeps exactly five tabs and no watchlist tab", () => {
    expect(TAB_ITEMS).toHaveLength(5);
    expect(TAB_ITEMS.map((tab: { id: string }) => tab.id)).toEqual([
      "movies",
      "tv",
      "search",
      "torrents",
      "settings",
    ]);
    expect(TAB_ITEMS.some((tab: { href: string }) => tab.href === "/watchlist")).toBe(
      false,
    );
  });
});

describe("frontend helpers — format.js and route-filter maps (R5.4–R7.3 foundations)", () => {
  test("formatBytes formats byte counts deterministically", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
    expect(formatBytes(1)).toBe("1 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 * 1024)).toBe("1 MB");
    expect(formatBytes(1024 ** 3)).toBe("1 GB");
    expect(formatBytes(1024 ** 4)).toBe("1 TB");
    expect(formatBytes(1024 ** 5)).toBe("1 PB");

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        (bytes) => {
          const text = formatBytes(bytes) as string;
          expect(text).toMatch(/^\d+(?:\.\d)? (?:B|KB|MB|GB|TB|PB)$/);
          expect(formatBytes(bytes)).toBe(text);
        },
      ),
    );
  });

  test("formatRuntime formats minutes deterministically", () => {
    expect(formatRuntime(0)).toBe("0m");
    expect(formatRuntime(45)).toBe("45m");
    expect(formatRuntime(60)).toBe("1h");
    expect(formatRuntime(90)).toBe("1h 30m");
    expect(formatRuntime(125)).toBe("2h 5m");
    expect(formatRuntime(null)).toBe("");
    expect(formatRuntime(undefined)).toBe("");
    expect(formatRuntime(Number.NaN)).toBe("");
    expect(formatRuntime(-1)).toBe("");

    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), (minutes) => {
        const text = formatRuntime(minutes) as string;
        expect(text).toMatch(/^(?:\d+h(?: \d+m)?|\d+m)$/);
        expect(formatRuntime(minutes)).toBe(text);
      }),
    );
  });

  test("formatDate formats YYYY-MM-DD dates deterministically in UTC", () => {
    expect(formatDate("2024-05-01")).toBe("May 1, 2024");
    expect(formatDate("2023-12-31")).toBe("Dec 31, 2023");
    expect(formatDate("2024-05-01T23:30:00Z")).toBe("May 1, 2024");
    expect(formatDate("1999-01-09")).toBe("Jan 9, 1999");
    for (const bad of ["", "not-a-date", null, undefined, "2024-13-40"]) {
      expect(formatDate(bad)).toBe("");
    }
  });

  test("imageUrl builds allowlisted TMDB image URLs", () => {
    expect(IMAGE_SIZES).toEqual([
      "w200",
      "w342",
      "w500",
      "w780",
      "w1280",
      "original",
    ]);
    expect(imageUrl("/abc.jpg")).toBe(
      "https://image.tmdb.org/t/p/w500/abc.jpg",
    );
    expect(imageUrl("/abc.jpg", "w342")).toBe(
      "https://image.tmdb.org/t/p/w342/abc.jpg",
    );
    expect(imageUrl("abc.jpg", "original")).toBe(
      "https://image.tmdb.org/t/p/original/abc.jpg",
    );
    expect(imageUrl("/abc.jpg", "w999")).toBe(
      "https://image.tmdb.org/t/p/w500/abc.jpg",
    );
    for (const empty of ["", null, undefined]) {
      expect(imageUrl(empty)).toBe("");
    }
  });

  test("route-filter maps cover every movie and TV filter", () => {
    expect(MOVIE_FILTER_KEYS).toEqual([
      "trending-day",
      "trending-week",
      "popular",
      "top-rated",
      "now-playing",
      "upcoming",
      "discover",
    ]);
    expect(TV_FILTER_KEYS).toEqual([
      "trending-day",
      "trending-week",
      "popular",
      "top-rated",
      "on-the-air",
      "airing-today",
      "discover",
    ]);
    for (const list of [MOVIE_FILTERS, TV_FILTERS]) {
      expect(Array.isArray(list)).toBe(true);
      for (const item of list) {
        expect(typeof item.key).toBe("string");
        expect(typeof item.label).toBe("string");
        expect(item.label.length).toBeGreaterThan(0);
      }
    }
    expect(MOVIE_FILTERS.map((item: { key: string }) => item.key)).toEqual(
      MOVIE_FILTER_KEYS,
    );
    expect(TV_FILTERS.map((item: { key: string }) => item.key)).toEqual(
      TV_FILTER_KEYS,
    );
  });
});

describe("CP51 — person route matching (R7.5)", () => {
  test("CP51/R7.5: /person/:id matches only digit IDs", () => {
    expect(matchRoute("/person/287")).toMatchObject({
      page: "person",
      params: { id: "287" },
    });
    expect(matchRoute("/person/abc").page).toBe("not-found");
    expect(matchRoute("/person/287/extra").page).toBe("not-found");
  });
});

describe("CP57 — collection and calendar routes (R10.3, R13.1)", () => {
  test("CP57/R10.3-R13.1: /collection/:id matches digits only and /calendar matches cleanly", () => {
    expect(matchRoute("/collection/726871")).toMatchObject({
      page: "collection",
      params: { id: "726871" },
    });
    expect(matchRoute("/collection/dune").page).toBe("not-found");
    expect(matchRoute("/calendar").page).toBe("calendar");
    expect(TAB_ITEMS.length).toBe(5);
  });
});
