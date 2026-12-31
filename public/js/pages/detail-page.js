// Shared movie / TV detail page: full-bleed backdrop, metadata, expandable
// overview, cast strip, TV seasons, and the sticky Find Torrents CTA.
import { api } from "../api.js";
import { deriveSeasons } from "../detail.js";
import { formatDate, formatRuntime, imageUrl } from "../format.js";
import { iconElement } from "../icons.js";
import { createEmptyState } from "../components/empty-state.js";
import { createChipScroller } from "../components/chip-scroller.js";
import { createSkeleton } from "../components/skeleton.js";
import { createBottomSheet } from "../components/bottom-sheet.js";
import { createTorrentSheet } from "../components/torrent-sheet.js";
import { createBookmarkButton } from "../components/bookmark-button.js";
import { haptic } from "../components/haptics.js";
import { showToast } from "../components/toast.js";
import { createPosterCard, posterTransitionName, clearActivePosterTransition } from "../components/poster-card.js";
import {
  buildEpisodeQuery,
  buildExternalLinks,
  pickBestTrailer,
} from "../discovery.js";
import {
  createToggleState,
  watchlistEntryFromDetail,
  watchlistToggleReducer,
} from "../watchlist.js";

const prefetchedDetails = new Set();

/**
 * Opportunistically warm the TMDB detail response on pointerdown.
 * Failures are swallowed silently; opening the detail page still loads normally.
 */
export function prefetchDetail(mediaType, id) {
  if (id === undefined || id === null || id === "") return;
  const kind = mediaType === "tv" ? "tv" : "movie";
  const key = `${kind}:${id}`;
  if (prefetchedDetails.has(key)) return;
  prefetchedDetails.add(key);
  const request =
    kind === "tv" ? api.tmdbTvDetail(id) : api.tmdbMovie(id);
  Promise.resolve(request).catch(() => {
    prefetchedDetails.delete(key);
  });
}

function createDetailSkeleton() {
  const wrap = document.createElement("div");
  wrap.className = "detail-skeleton";
  wrap.setAttribute("role", "status");
  wrap.setAttribute("aria-label", "Loading details");

  const backdrop = createSkeleton({ className: "detail-skeleton__backdrop" });
  const row = document.createElement("div");
  row.className = "detail-skeleton__row";
  const poster = createSkeleton({ className: "app-skeleton--poster" });
  poster.classList.add("detail-skeleton__poster");
  const lines = document.createElement("div");
  lines.className = "detail-skeleton__lines";
  lines.append(
    createSkeleton({ height: 26, width: "72%" }),
    createSkeleton({ height: 14, width: "48%" }),
    createSkeleton({ height: 14, width: "86%" }),
    createSkeleton({ height: 14, width: "64%" }),
  );
  row.append(poster, lines);
  wrap.append(backdrop, row, createSkeleton({ height: 92, width: "100%" }));
  return wrap;
}

function posterPlaceholder(kind, title) {
  const placeholder = document.createElement("div");
  placeholder.className = "detail-poster__placeholder";
  const iconNode = iconElement(kind === "tv" ? "tv" : "film", { size: 28 });
  if (iconNode) placeholder.append(iconNode);
  const label = document.createElement("span");
  label.textContent = title;
  placeholder.append(label);
  return placeholder;
}

function castAvatar(name, profileUrl, size = 24) {
  const avatar = document.createElement("div");
  avatar.className = "cast-card__avatar";
  if (profileUrl) {
    const img = document.createElement("img");
    img.src = profileUrl;
    img.alt = "";
    img.width = 84;
    img.height = 84;
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener(
      "error",
      () => {
        avatar.replaceChildren();
        const iconNode = iconElement("user", { size });
        if (iconNode) avatar.append(iconNode);
      },
      { once: true },
    );
    avatar.append(img);
  } else {
    const iconNode = iconElement("user", { size });
    if (iconNode) avatar.append(iconNode);
  }
  if (!profileUrl) avatar.setAttribute("aria-hidden", "true");
  return avatar;
}

export function createDetailPage({
  mediaType = "movie",
  params = {},
  signal,
  navigate,
} = {}) {
  const kind = mediaType === "tv" ? "tv" : "movie";
  const routeBase = kind === "tv" ? "/tv" : "/movies";
  const section = document.createElement("section");
  section.className = "page page--detail";

  let destroyed = false;
  let loadGeneration = 0;
  let torrentSheet = null;
  let trailerSheet = null;
  let castSheet = null;
  let toggleState = createToggleState({ known: false });
  let bookmarkButton = null;
  let compactBookmarkButton = null;
  let heroObserver = null;
  let compactScrollHandler = null;

  function applyToggleState(action) {
    toggleState = watchlistToggleReducer(toggleState, action);
    if (bookmarkButton) bookmarkButton.update(toggleState);
    if (compactBookmarkButton) compactBookmarkButton.update(toggleState);
  }

  function detachHeroWatcher() {
    if (heroObserver) {
      heroObserver.disconnect();
      heroObserver = null;
    }
    if (compactScrollHandler && typeof window !== "undefined") {
      window.removeEventListener("scroll", compactScrollHandler);
      compactScrollHandler = null;
    }
  }

  async function handleBookmarkToggle(title, data) {
    if (destroyed || toggleState.pending) return;
    const previous = toggleState;
    applyToggleState({ type: "begin" });
    try {
      if (previous.saved) {
        await api.watchlistRemove(kind, params.id, { signal });
        if (destroyed || signal?.aborted) return;
        applyToggleState({ type: "commit", saved: false });
        showToast(`Removed ${title} from watchlist`, { type: "success" });
      } else {
        const entry = watchlistEntryFromDetail(data, kind);
        await api.watchlistAdd(kind, params.id, entry, { signal });
        if (destroyed || signal?.aborted) return;
        applyToggleState({ type: "commit", saved: true });
        showToast(`Added ${title} to watchlist`, { type: "success" });
      }
    } catch (err) {
      if (destroyed || signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      applyToggleState({ type: "fail" });
      showToast("Could not update watchlist. Try again.", { type: "error" });
    }
  }

  function goBack() {
    haptic(6);
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
    } else if (typeof navigate === "function") {
      navigate(`${routeBase}/trending-week`);
    }
  }

  function renderError(err) {
    const wrap = document.createElement("div");
    wrap.className = "detail-error";
    const message =
      err && typeof err.message === "string" && err.message.trim()
        ? err.message
        : `Could not load this ${kind === "tv" ? "TV show" : "movie"}.`;
    wrap.append(
      createEmptyState({
        iconName: "alert-triangle",
        heading: `Couldn't load this ${kind === "tv" ? "TV show" : "movie"}`,
        description: message,
      }),
    );

    const actions = document.createElement("div");
    actions.className = "detail-error__actions";

    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--primary";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      haptic(6);
      void load();
    });

    const back = document.createElement("a");
    back.className = "btn btn--ghost";
    back.href = `${routeBase}/trending-week`;
    back.textContent = kind === "tv" ? "Browse TV" : "Browse movies";

    actions.append(retry, back);
    wrap.append(actions);
    section.replaceChildren(wrap);
  }

  function renderDetail(data) {
    const item = data && typeof data === "object" ? data : {};
    const title =
      typeof item.title === "string" && item.title.trim()
        ? item.title.trim()
        : "Untitled";
    const year =
      item.year !== null && item.year !== undefined && item.year !== ""
        ? String(item.year)
        : "";
    const rating = Number(item.rating);
    const ratingText = Number.isFinite(rating) && rating > 0 ? rating.toFixed(1) : "";
    const runtime = formatRuntime(item.runtime);
    const backdropUrl = imageUrl(item.backdropPath ?? item.posterPath, "w780");
    const posterUrl = imageUrl(item.posterPath, "w342");

    try {
      if (typeof document !== "undefined") {
        document.title = `${title} · Pandora`;
      }
    } catch {
      // Title updates are best-effort.
    }

    const hero = document.createElement("div");
    hero.className = "detail-hero";

    if (backdropUrl) {
      const backdrop = document.createElement("img");
      backdrop.className = "detail-backdrop";
      backdrop.src = backdropUrl;
      backdrop.alt = "";
      backdrop.decoding = "async";
      backdrop.addEventListener(
        "error",
        () => {
          backdrop.remove();
        },
        { once: true },
      );
      hero.append(backdrop);
    }

    const gradient = document.createElement("div");
    gradient.className = "detail-backdrop__gradient";

    const backButton = document.createElement("button");
    backButton.type = "button";
    backButton.className = "icon-button detail-back";
    backButton.setAttribute("aria-label", "Go back");
    const backIcon = iconElement("chevron-left", { size: 24 });
    if (backIcon) backButton.append(backIcon);
    backButton.addEventListener("click", goBack);

    const content = document.createElement("div");
    content.className = "detail-hero__content";

    const posterWrap = document.createElement("div");
    posterWrap.className = "detail-poster";
    posterWrap.style.viewTransitionName = posterTransitionName(
      kind,
      item.id ?? params.id,
    );
    if (posterUrl) {
      const img = document.createElement("img");
      img.src = posterUrl;
      img.alt = `${title} poster`;
      img.width = 342;
      img.height = 513;
      img.decoding = "async";
      img.addEventListener(
        "error",
        () => {
          posterWrap.replaceChildren(posterPlaceholder(kind, title));
        },
        { once: true },
      );
      posterWrap.append(img);
    } else {
      posterWrap.append(posterPlaceholder(kind, title));
    }

    const info = document.createElement("div");
    info.className = "detail-hero__info";

    const titleEl = document.createElement("h2");
    titleEl.className = "detail-title";
    titleEl.textContent = title;

    const meta = document.createElement("div");
    meta.className = "detail-meta";
    if (year) {
      const yearEl = document.createElement("span");
      yearEl.className = "detail-year";
      yearEl.textContent = year;
      meta.append(yearEl);
    }
    if (ratingText) {
      const ratingEl = document.createElement("span");
      ratingEl.className = "detail-rating";
      const star = iconElement("star", { size: 14 });
      if (star) ratingEl.append(star);
      const value = document.createElement("span");
      value.textContent = ratingText;
      ratingEl.append(value);
      meta.append(ratingEl);
    }
    if (runtime) {
      const runtimeEl = document.createElement("span");
      runtimeEl.className = "detail-runtime";
      runtimeEl.textContent = runtime;
      meta.append(runtimeEl);
    }
    const badge = document.createElement("span");
    badge.className = "detail-badge";
    badge.textContent = kind === "tv" ? "TV" : "Movie";
    meta.append(badge);

    const genreList = Array.isArray(item.genres) ? item.genres : [];
    const genres = document.createElement("div");
    genres.className = "detail-genres";
    if (genreList.length > 0) {
      genres.setAttribute("aria-label", "Genres");
      for (const genre of genreList) {
        if (!genre || typeof genre.name !== "string" || !genre.name.trim()) {
          continue;
        }
        const chip = document.createElement("span");
        chip.className = "detail-chip";
        chip.textContent = genre.name.trim();
        genres.append(chip);
      }
    }

    info.append(titleEl, meta);
    if (genres.childElementCount > 0) info.append(genres);
    content.append(posterWrap, info);
    hero.append(gradient, backButton, content);

    // Compact blurred sticky bar shown only after scrolling past the hero.
    const compactBar = document.createElement("div");
    compactBar.className = "detail-compact-bar";
    compactBar.dataset.visible = "false";
    compactBar.setAttribute("aria-hidden", "true");

    const compactBack = document.createElement("button");
    compactBack.type = "button";
    compactBack.className = "icon-button detail-compact-bar__back";
    compactBack.setAttribute("aria-label", "Go back");
    const compactBackIcon = iconElement("chevron-left", { size: 24 });
    if (compactBackIcon) compactBack.append(compactBackIcon);
    compactBack.addEventListener("click", goBack);
    compactBack.tabIndex = -1;

    const compactTitle = document.createElement("span");
    compactTitle.className = "detail-compact-bar__title";
    compactTitle.textContent = title;

    compactBookmarkButton = createBookmarkButton({
      title,
      state: toggleState,
      className: "detail-compact-bar__bookmark",
      onToggle: () => {
        void handleBookmarkToggle(title, item);
      },
    });
    compactBookmarkButton.element.tabIndex = -1;

    compactBar.append(compactBack, compactTitle, compactBookmarkButton.element);

    function setCompactVisible(visible) {
      const show = Boolean(visible);
      compactBar.dataset.visible = String(show);
      compactBar.setAttribute("aria-hidden", String(!show));
      backButton.setAttribute("aria-hidden", String(show));
      backButton.tabIndex = show ? -1 : 0;
      backButton.style.opacity = show ? "0" : "";
      backButton.style.pointerEvents = show ? "none" : "";
      compactBack.tabIndex = show ? 0 : -1;
      if (compactBookmarkButton) {
        compactBookmarkButton.element.tabIndex = show ? 0 : -1;
      }
    }

    // ---- Body sections ------------------------------------------------------
    const body = document.createElement("div");
    body.className = "detail-body";

    // Overview
    const overviewSection = document.createElement("section");
    overviewSection.className = "detail-section";
    const overviewHeading = document.createElement("h3");
    overviewHeading.className = "detail-section-title";
    overviewHeading.textContent = "Overview";
    overviewSection.append(overviewHeading);

    const overviewText =
      typeof item.overview === "string" ? item.overview.trim() : "";
    if (overviewText) {
      const overview = document.createElement("p");
      overview.className = "detail-overview";
      overview.id = "detail-overview";
      overview.textContent = overviewText;
      const expandable = overviewText.length > 180 || overviewText.split(/\s+/).length > 36;
      if (expandable) {
        overview.classList.add("is-clamped");
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "detail-overview__toggle";
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-controls", overview.id);
        toggle.textContent = "Read more";
        toggle.addEventListener("click", () => {
          haptic(6);
          const expanded = toggle.getAttribute("aria-expanded") === "true";
          toggle.setAttribute("aria-expanded", String(!expanded));
          overview.classList.toggle("is-clamped", expanded);
          toggle.textContent = expanded ? "Read more" : "Show less";
        });
        overviewSection.append(overview, toggle);
      } else {
        overviewSection.append(overview);
      }
    } else {
      const empty = document.createElement("p");
      empty.className = "detail-overview text-muted";
      empty.textContent = "No overview available.";
      overviewSection.append(empty);
    }
    body.append(overviewSection);

    // Quick actions: Watch Trailer + IMDb / TMDB external links
    const trailer = pickBestTrailer(item.videos);
    const extLinks = buildExternalLinks({
      mediaType: kind,
      id: item.id ?? params.id,
      externalIds: item.externalIds,
    });
    if (trailer || extLinks.length > 0) {
      const quickRow = document.createElement("div");
      quickRow.className = "detail-quick-actions";
      if (trailer) {
        const trailerBtn = document.createElement("button");
        trailerBtn.type = "button";
        trailerBtn.className = "btn btn--sm btn--ghost detail-trailer-btn";
        const playIcon = iconElement("play", { size: 16 });
        if (playIcon) trailerBtn.append(playIcon);
        trailerBtn.append(document.createTextNode("Watch Trailer"));
        trailerBtn.addEventListener("click", () => {
          haptic(6);
          if (!trailerSheet) {
            trailerSheet = createBottomSheet({
              title: trailer.name,
              snapPoints: ["full"],
              className: "trailer-sheet",
              onClose: () => {
                trailerSheet?.setContent(null);
              },
            });
          }
          const wrap = document.createElement("div");
          wrap.className = "trailer-wrap";
          const frame = document.createElement("iframe");
          frame.className = "trailer-frame";
          frame.src = trailer.embedUrl;
          frame.title = trailer.name;
          frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
          frame.allowFullscreen = true;
          frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
          const ext = document.createElement("a");
          ext.className = "btn btn--ghost trailer-external";
          ext.href = trailer.watchUrl;
          ext.target = "_blank";
          ext.rel = "noopener noreferrer";
          ext.textContent = "Open on YouTube";
          wrap.append(frame, ext);
          trailerSheet.setTitle(trailer.name);
          trailerSheet.setContent(wrap);
          trailerSheet.open();
        });
        quickRow.append(trailerBtn);
      }
      for (const link of extLinks) {
        const anchor = document.createElement("a");
        anchor.className = "btn btn--sm btn--ghost detail-ext-link";
        anchor.href = link.href;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        const ic = iconElement("external-link", { size: 14 });
        if (ic) anchor.append(ic);
        anchor.append(document.createTextNode(link.label));
        quickRow.append(anchor);
      }
      body.append(quickRow);
    }

    // Movie Collection / Franchise link
    if (kind === "movie" && item.collection && item.collection.id > 0) {
      const colLink = document.createElement("a");
      colLink.className = "detail-collection-link";
      colLink.href = `/collection/${item.collection.id}`;
      const ic = iconElement("layers", { size: 18 });
      if (ic) colLink.append(ic);
      const txt = document.createElement("span");
      txt.textContent = `Part of ${item.collection.name}`;
      const chev = iconElement("chevron-right", { size: 18 });
      colLink.append(txt);
      if (chev) colLink.append(chev);
      colLink.addEventListener("click", () => haptic(6));
      body.append(colLink);
    }

    // "Where to Watch" providers (gracefully hidden if empty/error)
    const providersSection = document.createElement("section");
    providersSection.className = "detail-section detail-providers";
    providersSection.hidden = true;
    body.append(providersSection);

    void api
      .tmdbWatchProviders(kind, item.id ?? params.id, undefined, { signal })
      .then((res) => {
        if (destroyed || signal?.aborted) return;
        const groups = [
          { label: "Stream", items: Array.isArray(res?.flatrate) ? res.flatrate : [] },
          { label: "Rent", items: Array.isArray(res?.rent) ? res.rent : [] },
          { label: "Buy", items: Array.isArray(res?.buy) ? res.buy : [] },
        ].filter((g) => g.items.length > 0);
        if (groups.length === 0) return;

        const heading = document.createElement("h3");
        heading.className = "detail-section-title";
        heading.textContent = `Where to Watch (${res.region || "US"})`;
        providersSection.append(heading);

        for (const group of groups) {
          const row = document.createElement("div");
          row.className = "provider-group";
          const lbl = document.createElement("span");
          lbl.className = "provider-group__label text-muted";
          lbl.textContent = group.label;
          const chips = document.createElement("div");
          chips.className = "provider-group__chips";
          for (const prov of group.items.slice(0, 8)) {
            const chip = document.createElement("span");
            chip.className = "detail-chip";
            chip.textContent = prov.name;
            chips.append(chip);
          }
          row.append(lbl, chips);
          providersSection.append(row);
        }
        if (res.link) {
          const attr = document.createElement("a");
          attr.className = "provider-attr text-muted";
          attr.href = res.link;
          attr.target = "_blank";
          attr.rel = "noopener noreferrer";
          attr.textContent = "Data via TMDB / JustWatch";
          providersSection.append(attr);
        }
        providersSection.hidden = false;
      })
      .catch(() => {
        // Hide gracefully on error.
      });

    // Cast (clickable cards -> /person/:id, optional View all bottom sheet)
    const castList = Array.isArray(item.cast)
      ? [...item.cast]
          .filter((member) => member && typeof member.name === "string" && member.name.trim())
          .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      : [];
    if (castList.length > 0) {
      const castSection = document.createElement("section");
      castSection.className = "detail-section";

      const castHeader = document.createElement("div");
      castHeader.className = "detail-section-header";
      const castHeading = document.createElement("h3");
      castHeading.className = "detail-section-title";
      castHeading.textContent = "Cast";
      castHeader.append(castHeading);

      if (castList.length > 20) {
        const viewAllBtn = document.createElement("button");
        viewAllBtn.type = "button";
        viewAllBtn.className = "btn btn--sm btn--ghost detail-section-action";
        viewAllBtn.textContent = `View all (${castList.length})`;
        viewAllBtn.addEventListener("click", () => {
          haptic(6);
          if (!castSheet) {
            castSheet = createBottomSheet({
              title: `Cast (${castList.length})`,
              snapPoints: ["half", "full"],
              className: "cast-sheet",
              onClose: () => {
                castSheet?.setContent(null);
              },
            });
          }
          const listWrap = document.createElement("div");
          listWrap.className = "cast-sheet-list";
          listWrap.setAttribute("role", "list");
          for (const member of castList) {
            const personId = Number(member.id);
            const row =
              Number.isInteger(personId) && personId > 0
                ? document.createElement("a")
                : document.createElement("div");
            row.className = "cast-sheet-row";
            row.setAttribute("role", "listitem");
            const name = member.name.trim();
            const roleText =
              typeof member.character === "string" ? member.character.trim() : "";
            if (row.tagName === "A") {
              row.href = `/person/${personId}`;
              row.setAttribute("aria-label", roleText ? `${name} as ${roleText}` : name);
              row.addEventListener("click", () => {
                haptic(6);
                castSheet?.close();
              });
            }
            const rowAvatar = castAvatar(name, imageUrl(member.profilePath, "w200"), 20);
            rowAvatar.classList.add("cast-sheet-row__avatar");
            const rowInfo = document.createElement("div");
            rowInfo.className = "cast-sheet-row__info";
            const rowName = document.createElement("p");
            rowName.className = "cast-sheet-row__name";
            rowName.textContent = name;
            rowInfo.append(rowName);
            if (roleText) {
              const rowRole = document.createElement("p");
              rowRole.className = "cast-sheet-row__character text-muted";
              rowRole.textContent = roleText;
              rowInfo.append(rowRole);
            }
            row.append(rowAvatar, rowInfo);
            if (row.tagName === "A") {
              const chev = iconElement("chevron-right", {
                size: 16,
                className: "cast-sheet-row__chevron",
              });
              if (chev) row.append(chev);
            }
            listWrap.append(row);
          }
          castSheet.setTitle(`Cast (${castList.length})`);
          castSheet.setContent(listWrap);
          castSheet.open();
        });
        castHeader.append(viewAllBtn);
      }

      const scroller = document.createElement("div");
      scroller.className = "cast-scroller";
      scroller.setAttribute("role", "list");
      scroller.setAttribute("aria-label", "Cast");

      for (const member of castList.slice(0, 20)) {
        const personId = Number(member.id);
        const name = member.name.trim();
        const roleText =
          typeof member.character === "string" ? member.character.trim() : "";
        const card =
          Number.isInteger(personId) && personId > 0
            ? document.createElement("a")
            : document.createElement("div");
        card.className = "cast-card";
        card.setAttribute("role", "listitem");
        if (card.tagName === "A") {
          card.href = `/person/${personId}`;
          card.setAttribute("aria-label", roleText ? `${name} as ${roleText}` : name);
          card.addEventListener("click", () => haptic(6));
        }
        const avatar = castAvatar(name, imageUrl(member.profilePath, "w200"));
        const nameEl = document.createElement("p");
        nameEl.className = "cast-card__name";
        nameEl.textContent = name;
        const character = document.createElement("p");
        character.className = "cast-card__character";
        character.textContent = roleText;
        card.append(avatar, nameEl);
        if (character.textContent) card.append(character);
        scroller.append(card);
      }
      castSection.append(castHeader, scroller);
      body.append(castSection);
    }

    // TV seasons + episode picker (tap episode -> S01E03 torrent search)
    const seasons = kind === "tv" ? deriveSeasons(item.seasons) : [];
    let selectedSeason = 1;
    if (seasons.length > 0) {
      const preferred = seasons.find((entry) => entry.seasonNumber >= 1);
      selectedSeason = (preferred ?? seasons[0]).seasonNumber;
    }

    function ensureTorrentSheet() {
      if (!torrentSheet) {
        torrentSheet = createTorrentSheet({
          mediaType: kind,
          title,
          year: year || null,
          season: selectedSeason,
          seasons,
          signal,
        });
      }
      return torrentSheet;
    }

    if (kind === "tv" && seasons.length > 0) {
      const seasonSection = document.createElement("section");
      seasonSection.className = "detail-section detail-seasons";

      const seasonHeading = document.createElement("h3");
      seasonHeading.className = "detail-section-title";
      seasonHeading.textContent = "Seasons & Episodes";

      const seasonInfo = document.createElement("p");
      seasonInfo.className = "detail-season-info text-muted";

      const episodesHost = document.createElement("div");
      episodesHost.className = "detail-episodes";
      let epGen = 0;

      async function loadEpisodes(seasonNum) {
        const myGen = ++epGen;
        episodesHost.replaceChildren(createSkeleton({ height: 56, radius: 10 }));
        try {
          const data = await api.tmdbSeason(item.id ?? params.id, seasonNum, { signal });
          if (destroyed || myGen !== epGen || signal?.aborted) return;
          const episodes = Array.isArray(data?.episodes) ? data.episodes : [];
          if (episodes.length === 0) {
            episodesHost.replaceChildren();
            return;
          }
          const list = document.createElement("div");
          list.className = "episode-list";
          for (const ep of episodes) {
            const row = document.createElement("div");
            row.className = "episode-row";
            const info = document.createElement("div");
            info.className = "episode-row__info";
            const code = document.createElement("span");
            code.className = "episode-row__code";
            code.textContent = `E${String(ep.episodeNumber).padStart(2, "0")}`;
            const epTitle = document.createElement("span");
            epTitle.className = "episode-row__title";
            epTitle.textContent = ep.name;
            const epMeta = document.createElement("span");
            epMeta.className = "episode-row__meta text-muted";
            const mParts = [];
            if (ep.airDate) mParts.push(formatDate(ep.airDate));
            if (ep.runtime) mParts.push(formatRuntime(ep.runtime));
            epMeta.textContent = mParts.join(" · ");
            info.append(code, epTitle);
            if (epMeta.textContent) info.append(epMeta);

            const findBtn = document.createElement("button");
            findBtn.type = "button";
            findBtn.className = "btn btn--sm btn--ghost episode-row__find";
            findBtn.setAttribute(
              "aria-label",
              `Find torrents for ${title} season ${seasonNum} episode ${ep.episodeNumber}`,
            );
            findBtn.textContent = "Find";
            findBtn.addEventListener("click", () => {
              haptic(8);
              const queryText = buildEpisodeQuery(title, seasonNum, ep.episodeNumber);
              ensureTorrentSheet().open({
                title,
                year: year || null,
                season: seasonNum,
                episode: ep.episodeNumber,
                query: queryText,
                seasons,
              });
            });
            row.append(info, findBtn);
            list.append(row);
          }
          episodesHost.replaceChildren(list);
        } catch {
          if (destroyed || myGen !== epGen) return;
          episodesHost.replaceChildren();
        }
      }

      function updateSeasonInfo() {
        const current = seasons.find(
          (entry) => entry.seasonNumber === selectedSeason,
        );
        if (!current) {
          seasonInfo.textContent = "";
          return;
        }
        const parts = [
          `${current.episodeCount} episode${current.episodeCount === 1 ? "" : "s"}`,
        ];
        const airDate = formatDate(current.airDate ?? "");
        if (airDate) parts.push(`premiered ${airDate}`);
        seasonInfo.textContent = parts.join(" · ");
      }

      const seasonChips = createChipScroller({
        items: seasons.map((entry) => ({
          value: String(entry.seasonNumber),
          label: entry.name,
        })),
        value: String(selectedSeason),
        label: "Season",
        onChange(next) {
          const parsed = Number(next);
          if (!Number.isInteger(parsed) || parsed < 0) return;
          selectedSeason = parsed;
          haptic(6);
          updateSeasonInfo();
          void loadEpisodes(selectedSeason);
        },
      });
      updateSeasonInfo();
      seasonSection.append(seasonHeading, seasonChips.element, seasonInfo, episodesHost);
      body.append(seasonSection);
      void loadEpisodes(selectedSeason);
    }

    // "More Like This" horizontal recommendations carousel
    const recsSection = document.createElement("section");
    recsSection.className = "detail-section detail-recs";
    recsSection.hidden = true;
    const recsHeading = document.createElement("h3");
    recsHeading.className = "detail-section-title";
    recsHeading.textContent = "More Like This";
    const recsScroller = document.createElement("div");
    recsScroller.className = "recs-scroller";
    recsSection.append(recsHeading, recsScroller);
    body.append(recsSection);

    void api
      .tmdbRecommendations(kind, item.id ?? params.id, { signal })
      .then((res) => {
        if (destroyed || signal?.aborted) return;
        const rows = Array.isArray(res?.results) ? res.results.slice(0, 12) : [];
        if (rows.length === 0) return;
        const frag = document.createDocumentFragment();
        for (const row of rows) {
          frag.append(createPosterCard(row, { mediaType: kind, viewTransition: false }));
        }
        recsScroller.replaceChildren(frag);
        recsSection.hidden = false;
      })
      .catch(() => {
        // Hide gracefully when unavailable.
      });

    // ---- Sticky Find Torrents CTA -------------------------------------------
    const cta = document.createElement("div");
    cta.className = "detail-cta";
    const ctaInner = document.createElement("div");
    ctaInner.className = "detail-cta__inner";

    bookmarkButton = createBookmarkButton({
      title,
      state: toggleState,
      className: "detail-cta__bookmark",
      onToggle: () => {
        void handleBookmarkToggle(title, item);
      },
    });

    const ctaButton = document.createElement("button");
    ctaButton.type = "button";
    ctaButton.className = "btn btn--primary detail-cta__button";
    ctaButton.setAttribute("aria-label", `Find torrents for ${title}`);
    const downloadIcon = iconElement("download", { size: 18 });
    if (downloadIcon) ctaButton.append(downloadIcon);
    const ctaLabel = document.createElement("span");
    ctaLabel.textContent = "Find Torrents";
    ctaButton.append(ctaLabel);
    ctaButton.addEventListener("click", () => {
      haptic(8);
      ensureTorrentSheet().open({
        title,
        year: year || null,
        season: selectedSeason,
        episode: null,
        seasons,
      });
    });
    ctaInner.append(bookmarkButton.element, ctaButton);
    cta.append(ctaInner);

    detachHeroWatcher();
    setCompactVisible(false);
    section.replaceChildren(compactBar, hero, body, cta);

    if (typeof IntersectionObserver !== "undefined") {
      heroObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          setCompactVisible(!entry.isIntersecting);
        },
        { threshold: 0.08, rootMargin: "-48px 0px 0px 0px" },
      );
      heroObserver.observe(hero);
    } else if (typeof window !== "undefined") {
      compactScrollHandler = () => {
        const threshold = Math.max(180, (hero.offsetHeight || 260) - 72);
        setCompactVisible((window.scrollY || 0) > threshold);
      };
      window.addEventListener("scroll", compactScrollHandler, { passive: true });
      compactScrollHandler();
    }
  }

  async function load() {
    const gen = ++loadGeneration;
    toggleState = createToggleState({ known: false });
    bookmarkButton = null;
    compactBookmarkButton = null;
    detachHeroWatcher();
    section.replaceChildren(createDetailSkeleton());
    const statusPromise = api
      .watchlistStatus(kind, params.id, { signal })
      .then((data) => ({ ok: true, data }))
      .catch((error) => ({ ok: false, error }));
    try {
      const data =
        kind === "tv"
          ? await api.tmdbTvDetail(params.id, { signal })
          : await api.tmdbMovie(params.id, { signal });
      if (destroyed || gen !== loadGeneration || signal?.aborted) return;
      renderDetail(data);

      const status = await statusPromise;
      if (destroyed || gen !== loadGeneration || signal?.aborted) return;
      if (status.ok) {
        applyToggleState({
          type: "load",
          saved: Boolean(status.data?.saved),
          known: true,
        });
      } else {
        const err = status.error;
        if (
          err &&
          (err.name === "AbortError" || err.name === "TimeoutError")
        ) {
          return;
        }
        // Status unavailable: never show saved; the add action stays idempotent.
        applyToggleState({ type: "load", known: false });
      }
    } catch (err) {
      if (destroyed || gen !== loadGeneration || signal?.aborted) return;
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        return;
      }
      renderError(err);
    }
  }

  function cleanup() {
    destroyed = true;
    loadGeneration += 1;
    detachHeroWatcher();
    clearActivePosterTransition();
    if (torrentSheet) {
      torrentSheet.destroy();
      torrentSheet = null;
    }
    if (trailerSheet) {
      trailerSheet.destroy();
      trailerSheet = null;
    }
    if (castSheet) {
      castSheet.destroy();
      castSheet = null;
    }
  }

  void load();

  return {
    element: section,
    cleanup,
    title: kind === "tv" ? "TV Show" : "Movie",
  };
}
