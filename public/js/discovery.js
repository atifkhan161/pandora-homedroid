// Pure, DOM-free discovery helpers: safe trailer picking, external IMDb/TMDB
// links, TV episode query builder, and person filmography filter.

const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const IMDB_ID_RE = /^tt\d+$/;

function trailerRank(video) {
  const type = typeof video?.type === "string" ? video.type.trim().toLowerCase() : "";
  const name = typeof video?.name === "string" ? video.name.trim().toLowerCase() : "";
  if (type === "trailer" && name.includes("official")) return 4;
  if (type === "trailer") return 3;
  if (type === "teaser") return 2;
  return 1;
}

/**
 * Pick the best safe YouTube video from a TMDB videos array.
 * Only accepts 11-character YouTube keys matching /^[A-Za-z0-9_-]{11}$/.
 */
export function pickBestTrailer(videos) {
  if (!Array.isArray(videos)) return null;
  let best = null;
  let bestRank = -1;
  for (const video of videos) {
    if (!video || typeof video !== "object") continue;
    const site = typeof video.site === "string" ? video.site.trim().toLowerCase() : "";
    const key = typeof video.key === "string" ? video.key.trim() : "";
    if (site !== "youtube" || !YOUTUBE_KEY_RE.test(key)) continue;
    const rank = trailerRank(video);
    if (rank > bestRank) {
      bestRank = rank;
      best = {
        key,
        name: typeof video.name === "string" && video.name.trim() ? video.name.trim() : "Trailer",
        type: typeof video.type === "string" ? video.type : "Trailer",
        embedUrl: `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0`,
        watchUrl: `https://www.youtube.com/watch?v=${key}`,
      };
    }
  }
  return best;
}

/**
 * Build safe external links for IMDb (when valid ^tt\d+$) and TMDB.
 */
export function buildExternalLinks({ mediaType = "movie", id, externalIds } = {}) {
  const links = [];
  const imdbRaw =
    typeof externalIds?.imdbId === "string" ? externalIds.imdbId.trim() : "";
  if (IMDB_ID_RE.test(imdbRaw)) {
    links.push({
      label: "IMDb",
      href: `https://www.imdb.com/title/${imdbRaw}/`,
    });
  }
  const numId = Number(id);
  if (Number.isInteger(numId) && numId > 0) {
    const kind = mediaType === "tv" ? "tv" : "movie";
    links.push({
      label: "TMDB",
      href: `https://www.themoviedb.org/${kind}/${numId}`,
    });
  }
  return links;
}

/**
 * Build a zero-padded episode search query: `Title S01E03`.
 */
export function buildEpisodeQuery(title, season, episode) {
  const cleanTitle = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  const s = Number.isInteger(Number(season)) && Number(season) >= 0 ? Number(season) : 1;
  const e = Number.isInteger(Number(episode)) && Number(episode) >= 0 ? Number(episode) : 1;
  const code = `S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}`;
  return cleanTitle ? `${cleanTitle} ${code}` : code;
}

/**
 * Filter normalized person credits by `all`, `movie`, or `tv`.
 */
export function filterPersonCredits(credits, filterKey = "all") {
  const list = Array.isArray(credits) ? credits : [];
  if (filterKey === "movie" || filterKey === "tv") {
    return list.filter((entry) => entry?.mediaType === filterKey);
  }
  return [...list];
}
