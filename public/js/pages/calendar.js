// Release Calendar page (/calendar): upcoming movie releases & TV next air dates
// strictly for titles saved in the user's Watchlist.
import { api } from "../api.js";
import { formatDate, imageUrl } from "../format.js";
import { iconElement } from "../icons.js";
import { createEmptyState } from "../components/empty-state.js";
import { createListSkeleton } from "../components/skeleton.js";
import { haptic } from "../components/haptics.js";
import { buildReleaseCalendar } from "../smart-discovery.js";

export function createCalendarPage({ signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--calendar";
  let destroyed = false;

  async function load() {
    section.replaceChildren(createListSkeleton(4));
    try {
      const wl = await api.watchlist({ signal });
      if (destroyed || signal?.aborted) return;
      const items = Array.isArray(wl?.items) ? wl.items : [];
      if (items.length === 0) {
        const panel = createEmptyState({
          iconName: "calendar",
          heading: "Nothing on your calendar",
          description: "Bookmark movies or TV shows to track their upcoming release and episode air dates here.",
        });
        const links = document.createElement("div");
        links.className = "watchlist-empty__links";
        const m = document.createElement("a");
        m.className = "btn btn--primary";
        m.href = "/movies/upcoming";
        m.textContent = "Browse Upcoming";
        const w = document.createElement("a");
        w.className = "btn";
        w.href = "/watchlist";
        w.textContent = "Open Watchlist";
        links.append(m, w);
        panel.append(links);
        section.replaceChildren(panel);
        return;
      }

      const settled = await Promise.allSettled(
        items.slice(0, 30).map((entry) =>
          entry.mediaType === "tv"
            ? api.tmdbTvDetail(entry.id, { signal })
            : api.tmdbMovie(entry.id, { signal }),
        ),
      );
      if (destroyed || signal?.aborted) return;

      const details = [];
      let failedCount = 0;
      for (const r of settled) {
        if (r.status === "fulfilled" && r.value) details.push(r.value);
        else failedCount += 1;
      }

      const groups = buildReleaseCalendar(details);
      const wrap = document.createElement("div");
      wrap.className = "calendar-page";

      if (failedCount > 0) {
        const notice = document.createElement("p");
        notice.className = "torrents-stale-banner";
        notice.textContent = `${failedCount} saved title${failedCount === 1 ? "" : "s"} couldn't be checked right now.`;
        wrap.append(notice);
      }

      if (groups.length === 0) {
        wrap.append(
          createEmptyState({
            iconName: "calendar",
            heading: "No upcoming dates",
            description: "None of your saved titles have an announced future release or episode air date.",
            link: { href: "/watchlist", label: "Back to Watchlist" },
          }),
        );
        section.replaceChildren(wrap);
        return;
      }

      for (const group of groups) {
        const groupEl = document.createElement("section");
        groupEl.className = "calendar-group";
        const dateHeading = document.createElement("h2");
        dateHeading.className = "calendar-group__date";
        dateHeading.textContent = formatDate(group.date) || group.date;
        groupEl.append(dateHeading);

        for (const entry of group.entries) {
          const row = document.createElement("a");
          row.className = "calendar-row";
          row.href = `/${entry.mediaType}/${entry.id}`;
          row.addEventListener("click", () => haptic(6));

          const thumb = document.createElement("div");
          thumb.className = "calendar-row__thumb";
          const poster = imageUrl(entry.posterPath, "w200");
          if (poster) {
            const img = document.createElement("img");
            img.src = poster;
            img.alt = "";
            img.loading = "lazy";
            thumb.append(img);
          } else {
            const ic = iconElement(entry.mediaType === "tv" ? "tv" : "film", { size: 20 });
            if (ic) thumb.append(ic);
          }

          const info = document.createElement("div");
          info.className = "calendar-row__info";
          const title = document.createElement("span");
          title.className = "calendar-row__title";
          title.textContent = entry.title;
          const sub = document.createElement("span");
          sub.className = "calendar-row__sub text-muted";
          sub.textContent = entry.subtitle;
          info.append(title, sub);

          const badge = document.createElement("span");
          badge.className = "detail-badge";
          badge.textContent = entry.mediaType === "tv" ? "TV" : "Movie";

          row.append(thumb, info, badge);
          groupEl.append(row);
        }
        wrap.append(groupEl);
      }
      section.replaceChildren(wrap);
    } catch (err) {
      if (destroyed || signal?.aborted) return;
      if (err?.name === "AbortError" || err?.name === "TimeoutError") return;
      const wrap = document.createElement("div");
      wrap.className = "detail-error";
      wrap.append(
        createEmptyState({
          iconName: "alert-triangle",
          heading: "Couldn't load calendar",
          description: err?.message || "Try again in a moment.",
        }),
      );
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--primary";
      retry.textContent = "Retry";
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
    title: "Calendar",
    cleanup() {
      destroyed = true;
    },
  };
}
