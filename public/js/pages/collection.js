// Movie Collection / Franchise page (/collection/:id).
import { api } from "../api.js";
import { imageUrl } from "../format.js";
import { createPosterCard } from "../components/poster-card.js";
import { createEmptyState } from "../components/empty-state.js";
import { createSkeleton, createPosterGridSkeleton } from "../components/skeleton.js";
import { haptic } from "../components/haptics.js";
import { watchlistKey } from "../watchlist.js";

export function createCollectionPage({ params = {}, signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--collection";
  let destroyed = false;

  async function load() {
    section.replaceChildren(
      createSkeleton({ height: 140, radius: 18 }),
      createPosterGridSkeleton(4),
    );
    try {
      const [col, wl] = await Promise.all([
        api.tmdbCollection(params.id, { signal }),
        api.watchlist({ signal }).catch(() => ({ items: [] })),
      ]);
      if (destroyed || signal?.aborted) return;

      const savedKeys = new Set(
        (Array.isArray(wl?.items) ? wl.items : []).map((item) => watchlistKey(item)),
      );

      const wrap = document.createElement("div");
      wrap.className = "collection-page";

      const hero = document.createElement("div");
      hero.className = "collection-hero";
      const bg = imageUrl(col.backdropPath ?? col.posterPath, "w780");
      if (bg) {
        const img = document.createElement("img");
        img.className = "collection-hero__bg";
        img.src = bg;
        img.alt = "";
        img.decoding = "async";
        hero.append(img);
      }
      const grad = document.createElement("div");
      grad.className = "detail-backdrop__gradient";
      const content = document.createElement("div");
      content.className = "collection-hero__content";
      const h2 = document.createElement("h2");
      h2.className = "detail-title";
      h2.textContent = col.name || "Collection";
      content.append(h2);
      if (col.overview) {
        const ov = document.createElement("p");
        ov.className = "detail-overview";
        ov.textContent = col.overview;
        content.append(ov);
      }
      hero.append(grad, content);
      wrap.append(hero);

      const parts = Array.isArray(col.parts) ? col.parts : [];
      if (parts.length === 0) {
        wrap.append(
          createEmptyState({
            iconName: "film",
            heading: "No movies listed",
            description: "TMDB didn't return any entries for this collection.",
          }),
        );
      } else {
        const grid = document.createElement("div");
        grid.className = "poster-grid";
        for (const movie of parts) {
          const tile = document.createElement("div");
          tile.className = "collection-tile";
          tile.append(createPosterCard(movie, { mediaType: "movie", viewTransition: false }));
          if (savedKeys.has(`movie:${movie.id}`)) {
            const badge = document.createElement("span");
            badge.className = "collection-saved-badge";
            badge.textContent = "Saved";
            tile.append(badge);
          }
          grid.append(tile);
        }
        wrap.append(grid);
      }

      section.replaceChildren(wrap);
      try {
        document.title = `${col.name} · Pandora`;
      } catch {
        // ignore
      }
    } catch (err) {
      if (destroyed || signal?.aborted) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      const wrap = document.createElement("div");
      wrap.className = "detail-error";
      wrap.append(
        createEmptyState({
          iconName: "alert-triangle",
          heading: "Couldn't load collection",
          description: err?.message || "Try again in a moment.",
          link: { href: "/movies/trending-week", label: "Browse Movies" },
        }),
      );
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--primary";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => {
        haptic(6);
        void load();
      });
      wrap.append(retry);
      section.replaceChildren(wrap);
    }
  }

  void load();

  return {
    element: section,
    title: "Collection",
    cleanup() {
      destroyed = true;
    },
  };
}
