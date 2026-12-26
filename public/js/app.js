// Pandora frontend bootstrap — plain ES module, no framework or build step.
import { createRouter } from "./router.js";
import { createAppShell } from "./components/app-shell.js";
import { createEmptyState } from "./components/empty-state.js";
import { createMoviesPage } from "./pages/movies.js";
import { createTvPage } from "./pages/tv.js";
import { createSearchPage } from "./pages/search.js";

const TITLE_BY_PAGE = {
  movies: "Movies",
  tv: "TV Shows",
  search: "Search",
  "movie-detail": "Movie",
  "tv-detail": "TV Show",
  torrents: "Torrents",
  settings: "Settings",
  "not-found": "Not Found",
};

function createPlaceholderPage({ iconName = "film", heading, description, link, title }) {
  return () => {
    const section = document.createElement("section");
    section.className = "page";
    const state = createEmptyState({ iconName, heading, description, link });
    section.append(state);
    return { element: section, title };
  };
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
    "movie-detail": ({ params }) =>
      createPlaceholderPage({
        iconName: "film",
        heading: "Movie details",
        description: `Details for movie #${params.id} and the Find Torrents sheet arrive in the detail task.`,
        title: "Movie",
      })(),
    "tv-detail": ({ params }) =>
      createPlaceholderPage({
        iconName: "tv",
        heading: "TV show details",
        description: `Details for TV show #${params.id}, season picker, and Find Torrents arrive in the detail task.`,
        title: "TV Show",
      })(),
    torrents: createPlaceholderPage({
      iconName: "download",
      heading: "Torrents",
      description:
        "Live qBittorrent transfers, speed cards, and plugin diagnostics arrive in the torrents task.",
      title: "Torrents",
    }),
    settings: createPlaceholderPage({
      iconName: "settings",
      heading: "Settings",
      description:
        "TMDB and qBittorrent credentials, connection tests, and theme controls arrive in the settings task.",
      title: "Settings",
    }),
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

  const shell = createAppShell({ doc: document });
  const router = createRouter({
    outlet: document.getElementById("app"),
    pages: buildPages(),
    notFound: notFoundPage(),
    onRouteChange(match) {
      const title = TITLE_BY_PAGE[match.page] ?? "Pandora";
      shell.setTitle(title);
      shell.setBack(
        match.page === "movie-detail" || match.page === "tv-detail",
      );
      shell.setActiveTab(match.path);
      shell.announce(`${title} loaded`);
    },
  });

  router.start();
  registerServiceWorker(shell);

  // Expose for page modules in later tasks during development/debugging.
  window.__pandora = { shell, router };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
