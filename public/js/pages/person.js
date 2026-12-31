// Person filmography page (/person/:id): photo, department, birth/death meta,
// expandable bio, Cast/Crew/All role filter, All/Movies/TV filter with live
// counts, sort selector, and full clickable poster grid with role subtitles.
import { api } from "../api.js";
import { formatDate, imageUrl } from "../format.js";
import { iconElement } from "../icons.js";
import { createSegmented } from "../components/segmented.js";
import { createPosterCard } from "../components/poster-card.js";
import { createEmptyState } from "../components/empty-state.js";
import { createSkeleton, createPosterGridSkeleton } from "../components/skeleton.js";
import { haptic } from "../components/haptics.js";
import {
  PERSON_SORT_OPTIONS,
  countPersonCredits,
  defaultPersonRoleFilter,
  filterAndSortPersonCredits,
  formatCreditRole,
  selectRoleCredits,
} from "../cast.js";

export function createPersonPage({ params = {}, signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--person";

  let destroyed = false;
  let roleKey = "cast";
  let filterKey = "all";
  let sortBy = "popularity";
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
      img.addEventListener(
        "error",
        () => {
          avatar.replaceChildren();
          const ic = iconElement("user", { size: 28 });
          if (ic) avatar.append(ic);
        },
        { once: true },
      );
      avatar.append(img);
    } else {
      const ic = iconElement("user", { size: 28 });
      if (ic) avatar.append(ic);
      avatar.setAttribute("aria-hidden", "true");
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
    if (p.deathday) metaParts.push(`Died ${formatDate(p.deathday)}`);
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

    const hasCast = Array.isArray(p.credits) && p.credits.length > 0;
    const hasCrew = Array.isArray(p.crewCredits) && p.crewCredits.length > 0;
    const showRoleFilter = hasCast && hasCrew;

    const creditsSection = document.createElement("section");
    creditsSection.className = "detail-section";

    const headingRow = document.createElement("div");
    headingRow.className = "detail-section-header";
    const heading = document.createElement("h3");
    heading.className = "detail-section-title";

    const sortWrap = document.createElement("label");
    sortWrap.className = "person-sort";
    const sortSr = document.createElement("span");
    sortSr.className = "sr-only";
    sortSr.textContent = "Sort filmography";
    const sortSelect = document.createElement("select");
    sortSelect.className = "person-sort__select";
    sortSelect.setAttribute("aria-label", "Sort filmography");
    for (const opt of PERSON_SORT_OPTIONS) {
      const optionEl = document.createElement("option");
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      optionEl.selected = opt.value === sortBy;
      sortSelect.append(optionEl);
    }
    sortSelect.addEventListener("change", () => {
      sortBy = sortSelect.value;
      haptic(6);
      renderCredits();
    });
    sortWrap.append(sortSr, sortSelect);
    headingRow.append(heading, sortWrap);

    const controls = document.createElement("div");
    controls.className = "person-controls";

    const gridHost = document.createElement("div");
    gridHost.className = "person-credits";

    const mediaSegmented = createSegmented({
      options: [
        { value: "all", label: "All (0)" },
        { value: "movie", label: "Movies (0)" },
        { value: "tv", label: "TV (0)" },
      ],
      value: filterKey,
      label: "Filter filmography by media type",
      onChange(next) {
        filterKey = next;
        haptic(6);
        renderCredits();
      },
    });

    function renderCredits() {
      const roleCredits = selectRoleCredits(p, roleKey);
      const counts = countPersonCredits(roleCredits);
      mediaSegmented.setLabel("all", `All (${counts.all})`);
      mediaSegmented.setLabel("movie", `Movies (${counts.movie})`);
      mediaSegmented.setLabel("tv", `TV (${counts.tv})`);

      const visible = filterAndSortPersonCredits(roleCredits, {
        mediaFilter: filterKey,
        sortBy,
      });
      heading.textContent = `Filmography (${visible.length})`;

      if (visible.length === 0) {
        gridHost.replaceChildren(
          createEmptyState({
            iconName: filterKey === "tv" ? "tv" : "film",
            heading: "No credits here",
            description: showRoleFilter
              ? "Try switching between All, Movies, and TV, or changing role filter."
              : "Try switching between All, Movies, and TV.",
          }),
        );
        return;
      }
      const grid = document.createElement("div");
      grid.className = "poster-grid";
      for (const entry of visible) {
        grid.append(
          createPosterCard(entry, {
            mediaType: entry.mediaType,
            subtitle: formatCreditRole(entry),
          }),
        );
      }
      gridHost.replaceChildren(grid);
    }

    if (showRoleFilter) {
      const roleSegmented = createSegmented({
        options: [
          { value: "cast", label: "Cast" },
          { value: "crew", label: "Crew" },
          { value: "all", label: "All" },
        ],
        value: roleKey,
        label: "Filter filmography by role",
        className: "person-role-filter",
        onChange(next) {
          roleKey = next;
          haptic(6);
          renderCredits();
        },
      });
      controls.append(roleSegmented.element);
    }

    controls.append(mediaSegmented.element);
    creditsSection.append(headingRow, controls, gridHost);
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
      roleKey = defaultPersonRoleFilter(data);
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
