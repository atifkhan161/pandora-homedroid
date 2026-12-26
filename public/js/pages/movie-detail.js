// Movie detail page (backdrop, metadata, cast, sticky Find Torrents CTA).
import { createDetailPage } from "./detail-page.js";

export function createMovieDetailPage(context = {}) {
  return createDetailPage({ ...context, mediaType: "movie" });
}
