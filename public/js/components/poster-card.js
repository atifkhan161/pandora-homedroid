// 2:3 poster card with title clamp, rating/year meta, press state and
// a shared view-transition-name hook for poster -> detail transitions.
import { formatYear, imageUrl } from "../format.js";
import { iconElement } from "../icons.js";
import { haptic } from "./haptics.js";
import { prefetchDetail } from "../pages/detail-page.js";

let activeTransitionEl = null;

export function clearActivePosterTransition() {
  if (!activeTransitionEl) return;
  try {
    activeTransitionEl.style.viewTransitionName = "";
  } catch {
    // ignore
  }
  activeTransitionEl = null;
}

export function activatePosterTransition(element, mediaType, id) {
  clearActivePosterTransition();
  if (!element || id === undefined || id === null) return;
  try {
    element.style.viewTransitionName = posterTransitionName(mediaType, id);
    activeTransitionEl = element;
  } catch {
    // ignore
  }
}

export function posterTransitionName(mediaType, id) {
  const kind = mediaType === "tv" ? "tv" : "movie";
  const safeId = String(id ?? "").replace(/[^A-Za-z0-9_-]/g, "") || "x";
  return `poster-${kind}-${safeId}`;
}

function makePlaceholder(mediaType, title) {
  const placeholder = document.createElement("div");
  placeholder.className = "poster-card__placeholder";
  const iconNode = iconElement(mediaType === "tv" ? "tv" : "film", { size: 28 });
  if (iconNode) placeholder.append(iconNode);
  const label = document.createElement("span");
  label.textContent = title;
  placeholder.append(label);
  return placeholder;
}

export function createPosterCard(
  item = {},
  { mediaType = "movie", eager = false, onSelect, viewTransition = true, subtitle = "" } = {},
) {
  const kind = mediaType === "tv" ? "tv" : "movie";
  const id = item.id;
  const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : "Untitled";
  const year =
    item.year !== null && item.year !== undefined && item.year !== ""
      ? String(item.year)
      : formatYear(item.releaseDate ?? item.firstAirDate ?? "");
  const rating = Number(item.rating);
  const ratingText = Number.isFinite(rating) && rating > 0 ? rating.toFixed(1) : "";

  const card = document.createElement("a");
  card.className = "poster-card";
  card.href = id !== undefined && id !== null ? `/${kind}/${encodeURIComponent(String(id))}` : "#";
  card.dataset.cardId = String(id ?? "");
  card.setAttribute(
    "aria-label",
    `${title}${year ? ` (${year})` : ""}${ratingText ? `, rated ${ratingText}` : ""}`,
  );

  const poster = document.createElement("div");
  poster.className = "poster-card__poster";

  const posterUrl = imageUrl(item.posterPath, "w342");
  if (posterUrl) {
    const img = document.createElement("img");
    img.src = posterUrl;
    img.alt = "";
    img.width = 342;
    img.height = 513;
    img.loading = eager ? "eager" : "lazy";
    img.decoding = "async";
    img.addEventListener(
      "error",
      () => {
        img.remove();
        poster.append(makePlaceholder(kind, title));
      },
      { once: true },
    );
    poster.append(img);
  } else {
    poster.append(makePlaceholder(kind, title));
  }

  const body = document.createElement("div");
  body.className = "poster-card__body";

  const titleEl = document.createElement("h3");
  titleEl.className = "poster-card__title";
  titleEl.textContent = title;

  const meta = document.createElement("div");
  meta.className = "poster-card__meta";
  if (year) {
    const yearEl = document.createElement("span");
    yearEl.className = "poster-card__year";
    yearEl.textContent = year;
    meta.append(yearEl);
  }
  if (ratingText) {
    const ratingEl = document.createElement("span");
    ratingEl.className = "poster-card__rating";
    const star = iconElement("star", { size: 12 });
    if (star) ratingEl.append(star);
    const value = document.createElement("span");
    value.textContent = ratingText;
    ratingEl.append(value);
    meta.append(ratingEl);
  }
  body.append(titleEl);
  const subtitleText = typeof subtitle === "string" ? subtitle.trim() : "";
  if (subtitleText) {
    const subEl = document.createElement("p");
    subEl.className = "poster-card__subtitle";
    subEl.textContent = subtitleText;
    body.append(subEl);
  }
  if (meta.childElementCount > 0) body.append(meta);

  card.append(poster, body);
  card.addEventListener(
    "pointerdown",
    () => {
      if (id !== undefined && id !== null) {
        prefetchDetail(kind, id);
      }
    },
    { passive: true },
  );
  card.addEventListener("click", () => {
    haptic(6);
    if (viewTransition && id !== undefined && id !== null) {
      activatePosterTransition(card, kind, id);
    }
    if (typeof onSelect === "function") onSelect(item);
  });

  return card;
}
