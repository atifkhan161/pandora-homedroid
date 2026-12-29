// Person filmography page (/person/:id): photo, department, expandable bio,
// All / Movies / TV filter, and clickable poster grid.
import { api } from "../api.js";
import { formatDate, imageUrl } from "../format.js";
import { iconElement } from "../icons.js";
import { createSegmented } from "../components/segmented.js";
import { createPosterCard } from "../components/poster-card.js";
import { createEmptyState } from "../components/empty-state.js";
import { createSkeleton, createPosterGridSkeleton } from "../components/skeleton.js";
import { haptic } from "../components/haptics.js";
import { filterPersonCredits } from "../discovery.js";

export function createPersonPage({ params = {}, signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--person";

  let destroyed = false;
  let filterKey = "all";
  let personData = null;

  function renderSkeleton() {
    const wrap = document.createElement("div");
    wrap.className = "person-skeleton";
    wrap.append(
      createSkeleton({ height: 112, radius: 18 }),
      createPosterGridSkeleton(6),
    );
    section.replaceChildren(wrap);
  }

  function renderError(err) {
    const wrap = document.createElement("div");
    wrap.className = "detail-error";
    wrap.append(
      createEmptyState({
        iconName: "alert-triangle",
        heading: "Couldn't load this person",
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

  function render() {
    if (!personData) return;
    const p = personData;
    const wrap = document.createElement("div");
    wrap.className = "person-page";

    const hero = document.createElement("div");
    hero.className = "person-hero";

    const avatar = document.createElement("div");
    avatar.className = "person-avatar";
    const profileUrl = imageUrl(p.profilePath, "w342");
    if (profileUrl) {
      const img = document.createElement("img");
      img.src = profileUrl;
      img.alt = p.name;
      img.loading = "eager";
      img.decoding = "async";
      img.addEventListener("error", () => {
        avatar.replaceChildren();
        const ic = iconElement("film", { size: 28 });
        if (ic) avatar.append(ic);
      }, { once: true });
      avatar.append(img);
    } else {
      const ic = iconElement("film", { size: 28 });
      if (ic) avatar.append(ic);
    }

    const info = document.createElement("div");
    info.className = "person-info";
    const nameEl = document.createElement("h2");
    nameEl.className = "person-name";
    nameEl.textContent = p.name;
    info.append(nameEl);

    const metaParts = [];
    if (p.knownForDepartment) metaParts.push(p.knownForDepartment);
    if (p.birthday) metaParts.push(`Born ${formatDate(p.birthday)}`);
    if (p.placeOfBirth) metaParts.push(p.placeOfBirth);
    if (metaParts.length > 0) {
      const metaEl = document.createElement("p");
      metaEl.className = "person-meta text-muted";
      metaEl.textContent = metaParts.join(" · ");
      info.append(metaEl);
    }
    hero.append(avatar, info);
    wrap.append(hero);

    if (p.biography) {
      const bioSection = document.createElement("section");
      bioSection.className = "detail-section";
      const bioTitle = document.createElement("h3");
      bioTitle.className = "detail-section-title";
      bioTitle.textContent = "Biography";
      const bio = document.createElement("p");
      bio.className = "detail-overview";
      bio.textContent = p.biography;
      bioSection.append(bioTitle, bio);
      if (p.biography.length > 220) {
        bio.classList.add("is-clamped");
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "detail-overview__toggle";
        toggle.setAttribute("aria-expanded", "false");
        toggle.textContent = "Read more";
        toggle.addEventListener("click", () => {
          const expanded = toggle.getAttribute("aria-expanded") === "true";
          toggle.setAttribute("aria-expanded", String(!expanded));
          bio.classList.toggle("is-clamped", expanded);
          toggle.textContent = expanded ? "Read more" : "Show less";
          haptic(6);
        });
        bioSection.append(toggle);
      }
      wrap.append(bioSection);
    }

    const credits = Array.isArray(p.credits) ? p.credits : [];
    const creditsSection = document.createElement("section");
    creditsSection.className = "detail-section";
    const heading = document.createElement("h3");
    heading.className = "detail-section-title";
    heading.textContent = `Filmography (${credits.length})`;

    const gridHost = document.createElement("div");
    gridHost.className = "person-credits";

    function renderCredits() {
      const visible = filterPersonCredits(credits, filterKey);
      if (visible.length === 0) {
        gridHost.replaceChildren(
          createEmptyState({
            iconName: filterKey === "tv" ? "tv" : "film",
            heading: "No credits here",
            description: "Try switching between All, Movies, and TV.",
          }),
        );
        return;
      }
      const grid = document.createElement("div");
      grid.className = "poster-grid";
      for (const entry of visible) {
        grid.append(createPosterCard(entry, { mediaType: entry.mediaType }));
      }
      gridHost.replaceChildren(grid);
    }

    const segmented = createSegmented({
      options: [
        { value: "all", label: "All" },
        { value: "movie", label: "Movies" },
        { value: "tv", label: "TV" },
      ],
      value: filterKey,
      label: "Filter filmography",
      onChange(next) {
        filterKey = next;
        haptic(6);
        renderCredits();
      },
    });

    creditsSection.append(heading, segmented.element, gridHost);
    renderCredits();
    wrap.append(creditsSection);

    section.replaceChildren(wrap);
  }

  async function load() {
    renderSkeleton();
    try {
      const data = await api.tmdbPerson(params.id, { signal });
      if (destroyed || signal?.aborted) return;
      personData = data;
      render();
      try {
        document.title = `${data.name} · Pandora`;
      } catch {
        // ignore
      }
    } catch (err) {
      if (destroyed || signal?.aborted) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      renderError(err);
    }
  }

  void load();

  return {
    element: section,
    title: "Person",
    cleanup() {
      destroyed = true;
    },
  };
}
