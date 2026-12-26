// Fixed 5-tab bottom navigation (thumb zone, safe-area padded).
import { escapeHtml } from "../format.js";
import { icon } from "../icons.js";
import { haptic } from "./haptics.js";

export const TAB_ITEMS = Object.freeze([
  {
    id: "movies",
    label: "Movies",
    href: "/movies/trending-week",
    icon: "film",
    match: ["movies", "movie"],
  },
  {
    id: "tv",
    label: "TV",
    href: "/tv/trending-week",
    icon: "tv",
    match: ["tv"],
  },
  {
    id: "search",
    label: "Search",
    href: "/search",
    icon: "search",
    match: ["search"],
  },
  {
    id: "torrents",
    label: "Torrents",
    href: "/torrents",
    icon: "download",
    match: ["torrents"],
  },
  {
    id: "settings",
    label: "Settings",
    href: "/settings",
    icon: "settings",
    match: ["settings"],
  },
]);

export function activeTabFor(pathname = "/") {
  if (typeof pathname !== "string") return null;
  const first = pathname.split(/[?#]/)[0].split("/").filter(Boolean)[0];
  if (!first) return null;
  for (const tab of TAB_ITEMS) {
    if (tab.match.includes(first)) return tab.id;
  }
  return null;
}

export function createTabBar({ path = "/", onNavigate } = {}) {
  const nav = document.createElement("nav");
  nav.className = "tab-bar";
  nav.setAttribute("aria-label", "Primary navigation");
  const links = new Map();

  for (const item of TAB_ITEMS) {
    const link = document.createElement("a");
    link.className = "tab-bar__link";
    link.href = item.href;
    link.dataset.tab = item.id;
    link.innerHTML = `<span class="tab-bar__icon">${icon(item.icon, { size: 24 })}</span><span class="tab-bar__label">${escapeHtml(item.label)}</span>`;
    link.addEventListener("click", (event) => {
      haptic(6);
      if (typeof onNavigate === "function") onNavigate(item, event);
    });
    links.set(item.id, link);
    nav.append(link);
  }

  function setActive(pathname = "/") {
    const active = activeTabFor(pathname);
    for (const [id, link] of links) {
      const isActive = id === active;
      link.classList.toggle("is-active", isActive);
      if (isActive) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  setActive(path);

  return { element: nav, setActive };
}
