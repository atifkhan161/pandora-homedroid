// Pandora frontend bootstrap — plain ES module, no framework or build step.
import { createRouter } from "./router.js";
import { createAppShell } from "./components/app-shell.js";
import { createEmptyState } from "./components/empty-state.js";
import { createMoviesPage } from "./pages/movies.js";
import { createTvPage } from "./pages/tv.js";
import { createSearchPage } from "./pages/search.js";
import { createMovieDetailPage } from "./pages/movie-detail.js";
import { createTvDetailPage } from "./pages/tv-detail.js";
import { createTorrentsPage } from "./pages/torrents.js";
import { createSettingsPage } from "./pages/settings.js";
import { createWatchlistPage } from "./pages/watchlist.js";
import { createPersonPage } from "./pages/person.js";
import { createCollectionPage } from "./pages/collection.js";
import { createCalendarPage } from "./pages/calendar.js";
import { iconElement } from "./icons.js";
import { activeTabFor } from "./components/tab-bar.js";
import { prefersReducedMotion } from "./components/transitions.js";
import { planTabTap } from "./ux.js";
import { watchSystemTheme } from "./themes.js";

const TITLE_BY_PAGE = {
  movies: "Movies",
  tv: "TV Shows",
  search: "Search",
  "movie-detail": "Movie",
  "tv-detail": "TV Show",
  person: "Person",
  collection: "Collection",
  calendar: "Calendar",
  watchlist: "Watchlist",
  torrents: "Torrents",
  settings: "Settings",
  "not-found": "Not Found",
};

const WATCHLIST_ACTION_PAGES = new Set(["movies", "tv", "search"]);

function createWatchlistAction() {
  const link = document.createElement("a");
  link.className = "icon-button app-header__action";
  link.href = "/watchlist";
  link.setAttribute("aria-label", "Watchlist");
  link.title = "Watchlist";
  const iconNode = iconElement("bookmark", { size: 22 });
  if (iconNode) link.append(iconNode);
  return link;
}

function createCalendarAction() {
  const link = document.createElement("a");
  link.className = "icon-button app-header__action";
  link.href = "/calendar";
  link.setAttribute("aria-label", "Release calendar");
  link.title = "Release calendar";
  const iconNode = iconElement("calendar", { size: 22 });
  if (iconNode) link.append(iconNode);
  return link;
}

function notFoundPage() {
  return () => {
    const section = document.createElement("section");
    section.className = "page";
    section.append(
      createEmptyState({
        iconName: "alert-triangle",
        heading: "Page not found",
        description: "That screen doesn't exist. Head back to the movies list.",
        link: { href: "/movies/trending-week", label: "Go to Movies" },
      }),
    );
    return { element: section, title: "Not Found" };
  };
}

function buildPages() {
  return {
    movies: (context) => createMoviesPage(context),
    tv: (context) => createTvPage(context),
    search: (context) => createSearchPage(context),
    "movie-detail": (context) => createMovieDetailPage(context),
    "tv-detail": (context) => createTvDetailPage(context),
    person: (context) => createPersonPage(context),
    collection: (context) => createCollectionPage(context),
    calendar: (context) => createCalendarPage(context),
    watchlist: (context) => createWatchlistPage(context),
    torrents: (context) => createTorrentsPage(context),
    settings: (context) => createSettingsPage(context),
  };
}

function registerServiceWorker(shell) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (!window.isSecureContext) return;

  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  navigator.serviceWorker
    .register("/sw.js")
    .then((registration) => {
      const notify = (worker) => {
        if (!worker) return;
        shell.showUpdateToast(() => worker.postMessage({ type: "SKIP_WAITING" }));
      };
      if (registration.waiting) notify(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (
            installing.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            notify(installing);
          }
        });
      });
    })
    .catch(() => {
      // Service workers are unavailable on insecure origins — app still runs.
    });
}

let booted = false;

function boot() {
  if (booted) return;
  booted = true;

  let router = null;
  const shell = createAppShell({
    doc: document,
    onNavigate(item, event) {
      if (!router) return;
      const currentPath = `${window.location.pathname}${window.location.search}`;
      const action = planTabTap({
        tabId: item.id,
        activeTabId: activeTabFor(window.location.pathname),
        currentPath,
        tabRootHref: item.href,
        scrollY: window.scrollY || 0,
      });
      if (action === "scroll-top") {
        event.preventDefault();
        window.scrollTo({
          top: 0,
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      } else if (action === "noop") {
        event.preventDefault();
      } else if (action === "navigate-root") {
        event.preventDefault();
        router.navigate(item.href);
      }
    },
  });
  router = createRouter({
    outlet: document.getElementById("app"),
    pages: buildPages(),
    notFound: notFoundPage(),
    onRouteChange(match) {
      const title = TITLE_BY_PAGE[match.page] ?? "Pandora";
      const isDetail =
        match.page === "movie-detail" || match.page === "tv-detail";
      shell.setTitle(title);
      shell.setBack(
        match.page === "person" ||
          match.page === "collection" ||
          match.page === "calendar",
      );
      shell.setHeaderHidden(isDetail);
      shell.setDetailRoute(isDetail);
      shell.setTabBarHidden(isDetail);
      shell.setActions(
        WATCHLIST_ACTION_PAGES.has(match.page)
          ? createWatchlistAction()
          : match.page === "watchlist"
            ? createCalendarAction()
            : null,
      );
      shell.setActiveTab(match.path);
      shell.announce(`${title} loaded`);
    },
  });

  router.start();
  watchSystemTheme();
  registerServiceWorker(shell);

  // Expose for page modules in later tasks during development/debugging.
  window.__pandora = { shell, router };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
