import { MOVIE_FILTER_KEYS, TV_FILTER_KEYS } from "./format.js";
import { runViewTransition } from "./components/transitions.js";
import { classifyNavDirection } from "./ux.js";

const DIGIT_ID = /^\d+$/;
const DEFAULT_MOVIES_FILTER = "trending-week";

/**
 * Declarative route table. Patterns with `:param` are constrained by the
 * route's segment rules so `/tv/:filter` and `/tv/:id` never collide.
 */
export const ROUTES = Object.freeze([
  Object.freeze({
    name: "home",
    pattern: "/",
    page: "movies",
    defaultParams: Object.freeze({ filter: DEFAULT_MOVIES_FILTER }),
    redirect: `/movies/${DEFAULT_MOVIES_FILTER}`,
  }),
  Object.freeze({
    name: "movies",
    pattern: "/movies/:filter",
    page: "movies",
    segmentRules: Object.freeze({ filter: { values: MOVIE_FILTER_KEYS } }),
  }),
  Object.freeze({
    name: "tv",
    pattern: "/tv/:filter",
    page: "tv",
    segmentRules: Object.freeze({ filter: { values: TV_FILTER_KEYS } }),
  }),
  Object.freeze({
    name: "search",
    pattern: "/search",
    page: "search",
  }),
  Object.freeze({
    name: "movie-detail",
    pattern: "/movie/:id",
    page: "movie-detail",
    segmentRules: Object.freeze({ id: { pattern: DIGIT_ID } }),
  }),
  Object.freeze({
    name: "tv-detail",
    pattern: "/tv/:id",
    page: "tv-detail",
    segmentRules: Object.freeze({ id: { pattern: DIGIT_ID } }),
  }),
  Object.freeze({
    name: "person",
    pattern: "/person/:id",
    page: "person",
    segmentRules: Object.freeze({ id: { pattern: DIGIT_ID } }),
  }),
  Object.freeze({
    name: "collection",
    pattern: "/collection/:id",
    page: "collection",
    segmentRules: Object.freeze({ id: { pattern: DIGIT_ID } }),
  }),
  Object.freeze({
    name: "calendar",
    pattern: "/calendar",
    page: "calendar",
  }),
  Object.freeze({
    name: "watchlist",
    pattern: "/watchlist",
    page: "watchlist",
  }),
  Object.freeze({
    name: "torrents",
    pattern: "/torrents",
    page: "torrents",
  }),
  Object.freeze({
    name: "settings",
    pattern: "/settings",
    page: "settings",
  }),
]);

function notFound(path) {
  return {
    name: "not-found",
    page: "not-found",
    params: {},
    pattern: null,
    path,
  };
}

function normalizePathname(input) {
  if (typeof input !== "string" || input.length === 0) return null;
  if (!input.startsWith("/")) return null;
  // Strip query and hash before matching.
  const cut = input.search(/[?#]/);
  let pathname = cut === -1 ? input : input.slice(0, cut);
  if (pathname.includes("\0") || pathname.includes("\\")) return null;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.replace(/\/+$/, "");
  }
  if (pathname === "") pathname = "/";
  if (!pathname.startsWith("/")) return null;
  return pathname;
}

function decodeSegments(pathname) {
  if (pathname === "/") return [];
  const rawSegments = pathname.slice(1).split("/");
  const segments = [];
  for (const raw of rawSegments) {
    if (raw === "") return null;
    let decoded;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (
      decoded === "" ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return null;
    }
    segments.push(decoded);
  }
  return segments;
}

function segmentMatches(rule, value) {
  if (!rule) return true;
  if (Array.isArray(rule.values)) return rule.values.includes(value);
  if (rule.pattern instanceof RegExp) return rule.pattern.test(value);
  return false;
}

/**
 * Match a pathname (optionally with query/hash) against ROUTES.
 * Always returns a result object; unknown paths return page "not-found".
 */
export function matchRoute(input) {
  const pathname = normalizePathname(input);
  if (pathname === null) return notFound(typeof input === "string" ? input : "");
  const segments = decodeSegments(pathname);
  if (segments === null) return notFound(pathname);

  for (const route of ROUTES) {
    const patternSegments =
      route.pattern === "/" ? [] : route.pattern.slice(1).split("/");
    if (patternSegments.length !== segments.length) continue;

    const params = {};
    let matched = true;
    for (let i = 0; i < patternSegments.length; i += 1) {
      const patternPart = patternSegments[i];
      const value = segments[i];
      if (patternPart.startsWith(":")) {
        const name = patternPart.slice(1);
        const rule = route.segmentRules?.[name];
        if (!segmentMatches(rule, value)) {
          matched = false;
          break;
        }
        params[name] = value;
      } else if (patternPart !== value) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    if (route.defaultParams) {
      for (const [key, value] of Object.entries(route.defaultParams)) {
        if (params[key] === undefined) params[key] = value;
      }
    }

    const result = {
      name: route.name,
      page: route.page,
      params,
      pattern: route.pattern,
      path: pathname,
    };
    if (route.redirect) result.redirect = route.redirect;
    return result;
  }

  return notFound(pathname);
}

function currentLocationKey(win) {
  return `${win.location.pathname}${win.location.search}`;
}

/**
 * Create a history-API router bound to a DOM outlet.
 *
 * Page renderers receive `{ params, path, query, signal, match, navigate, replace }`
 * and may return a DOM Node, a string, or `{ element, cleanup, title }`.
 */
export function createRouter({
  outlet,
  pages = {},
  notFound: notFoundRenderer,
  onRouteChange,
  onBeforeLeave,
  windowImpl = typeof window !== "undefined" ? window : null,
  documentImpl = typeof document !== "undefined" ? document : null,
} = {}) {
  if (!windowImpl || !documentImpl) {
    throw new Error("createRouter requires a browser window and document");
  }
  if (!outlet) throw new Error("createRouter requires an outlet element");

  const win = windowImpl;
  const doc = documentImpl;
  const scrollPositions = new Map();
  let currentMatch = null;
  let currentCleanup = null;
  let currentController = null;
  let currentKey = null;
  let lastIndex = 0;
  let navId = 0;
  let started = false;

  function readIndex() {
    const state = win.history.state;
    if (state && state.__pandora && Number.isInteger(state.idx)) {
      return state.idx;
    }
    return lastIndex;
  }

  function saveCurrentScroll() {
    if (!currentKey) return;
    scrollPositions.set(currentKey, win.scrollY ?? 0);
  }

  function runCleanup() {
    if (currentController) {
      currentController.abort();
      currentController = null;
    }
    if (typeof currentCleanup === "function") {
      try {
        currentCleanup();
      } catch (err) {
        console.error("Route cleanup failed", err);
      }
    }
    currentCleanup = null;
  }

  function resolveRenderer(match) {
    if (match.page === "not-found") {
      return notFoundRenderer ?? pages["not-found"] ?? null;
    }
    return pages[match.page] ?? null;
  }

  function renderFallback(match) {
    const section = doc.createElement("section");
    section.className = "page page--fallback";
    const h2 = doc.createElement("h2");
    h2.textContent = match.page === "not-found" ? "Page not found" : "Coming soon";
    const p = doc.createElement("p");
    p.className = "text-muted";
    p.textContent =
      match.page === "not-found"
        ? `Nothing lives at ${match.path}.`
        : `${match.page} is not available yet.`;
    section.append(h2, p);
    return { element: section, title: h2.textContent };
  }

  async function renderCurrent({ direction = "none", restoreScroll = false } = {}) {
    const myNav = ++navId;
    const match = matchRoute(currentLocationKey(win));
    currentMatch = match;

    runCleanup();
    const controller = new AbortController();
    currentController = controller;

    const renderer = resolveRenderer(match);
    let result;
    if (typeof renderer === "function") {
      const query = new URLSearchParams(win.location.search);
      result = renderer({
        params: { ...match.params },
        path: match.path,
        query,
        signal: controller.signal,
        match,
        navigate,
        replace,
      });
      if (result && typeof result.then === "function") {
        result = await result;
      }
    } else {
      result = renderFallback(match);
    }

    if (myNav !== navId) return;

    let element;
    let cleanup;
    let title;
    if (result && typeof result === "object" && "element" in result) {
      element = result.element;
      cleanup = result.cleanup;
      title = result.title;
    } else {
      element = result;
    }

    if (element === null || element === undefined) {
      element = renderFallback(match).element;
    } else if (typeof element === "string") {
      const wrapper = doc.createElement("div");
      wrapper.textContent = element;
      element = wrapper;
    }

    currentCleanup = typeof cleanup === "function" ? cleanup : null;

    if (typeof onRouteChange === "function") {
      try {
        onRouteChange(match, { direction });
      } catch (err) {
        console.error("onRouteChange failed", err);
      }
    }

    await runViewTransition(
      () => {
        outlet.replaceChildren(element);
      },
      { direction },
    );

    if (myNav !== navId) return;

    currentKey = currentLocationKey(win);
    if (restoreScroll) {
      const y = scrollPositions.get(currentKey) ?? 0;
      win.scrollTo(0, y);
    } else {
      win.scrollTo(0, 0);
    }

    const baseTitle = title ?? match.page ?? "Pandora";
    doc.title = baseTitle ? `${baseTitle} · Pandora` : "Pandora";

    if (typeof globalThis !== "undefined" && globalThis.basecoat?.initAll) {
      try {
        globalThis.basecoat.initAll();
      } catch (err) {
        console.error("Basecoat init failed", err);
      }
    }
  }

  function navigate(href, { replace: shouldReplace = false, direction } = {}) {
    if (!started) return;
    let url;
    try {
      url = new URL(href, win.location.href);
    } catch {
      return;
    }
    if (url.origin !== win.location.origin) {
      win.location.href = url.href;
      return;
    }

    // Resolve root/redirect routes to their canonical path.
    let target = url.pathname;
    let match = matchRoute(target);
    let replaceMode = shouldReplace;
    if (match.redirect) {
      target = match.redirect;
      match = matchRoute(target);
      replaceMode = true;
    }
    const nextHref = `${target}${url.search}${url.hash}`;
    const sameAsCurrent = nextHref === `${win.location.pathname}${win.location.search}${win.location.hash}`;
    if (sameAsCurrent && !replaceMode) {
      win.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (typeof onBeforeLeave === "function") {
      try {
        onBeforeLeave(currentMatch);
      } catch (err) {
        console.error("onBeforeLeave failed", err);
      }
    }
    saveCurrentScroll();

    const idx = readIndex();
    const nextIdx = replaceMode ? idx : idx + 1;
    const state = { __pandora: true, idx: nextIdx };
    if (replaceMode) {
      win.history.replaceState(state, "", nextHref);
    } else {
      win.history.pushState(state, "", nextHref);
    }
    lastIndex = nextIdx;
    const nextDirection =
      direction ??
      classifyNavDirection({
        from: currentMatch?.page,
        to: match.page,
        historyAction: "push",
        replace: replaceMode,
      });
    void renderCurrent({
      direction: nextDirection,
      restoreScroll: false,
    });
  }

  function replace(href) {
    navigate(href, { replace: true, direction: "none" });
  }

  function onPopState() {
    if (typeof onBeforeLeave === "function") {
      try {
        onBeforeLeave(currentMatch);
      } catch (err) {
        console.error("onBeforeLeave failed", err);
      }
    }
    saveCurrentScroll();
    const nextIdx = readIndex();
    const nextMatch = matchRoute(currentLocationKey(win));
    const direction = classifyNavDirection({
      from: currentMatch?.page,
      to: nextMatch.page,
      historyAction: nextIdx < lastIndex ? "pop" : "push",
      replace: false,
    });
    lastIndex = nextIdx;
    void renderCurrent({ direction, restoreScroll: true });
  }

  function onDocumentClick(event) {
    if (event.defaultPrevented) return;
    if (event.button !== undefined && event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!target || typeof target.closest !== "function") return;
    const anchor = target.closest("a[href]");
    if (!anchor) return;
    if (anchor.target && anchor.target !== "_self") return;
    if (anchor.hasAttribute("download")) return;
    if (anchor.dataset.noRouter !== undefined) return;
    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("#")) return;
    let url;
    try {
      url = new URL(href, win.location.href);
    } catch {
      return;
    }
    if (url.origin !== win.location.origin) return;
    if (url.pathname === win.location.pathname && url.search === win.location.search && url.hash) {
      return;
    }
    event.preventDefault();
    navigate(url.href);
  }

  async function start() {
    if (started) return;
    started = true;
    if (win.history.scrollRestoration) {
      win.history.scrollRestoration = "manual";
    }
    if (!(win.history.state && win.history.state.__pandora)) {
      win.history.replaceState({ __pandora: true, idx: 0 }, "", win.location.href);
      lastIndex = 0;
    } else {
      lastIndex = readIndex();
    }

    // Canonicalize "/" to the default movies filter on first load.
    const initial = matchRoute(currentLocationKey(win));
    if (initial.redirect) {
      win.history.replaceState({ __pandora: true, idx: lastIndex }, "", initial.redirect);
    }

    win.addEventListener("popstate", onPopState);
    doc.addEventListener("click", onDocumentClick);
    await renderCurrent({ direction: "none", restoreScroll: false });
  }

  function refresh() {
    return renderCurrent({ direction: "none", restoreScroll: false });
  }

  function destroy() {
    started = false;
    win.removeEventListener("popstate", onPopState);
    doc.removeEventListener("click", onDocumentClick);
    runCleanup();
    currentMatch = null;
    currentKey = null;
  }

  return {
    start,
    navigate,
    replace,
    refresh,
    destroy,
    get current() {
      return currentMatch;
    },
  };
}

export { DEFAULT_MOVIES_FILTER };
