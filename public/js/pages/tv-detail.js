// TV detail page (metadata, cast, season selector, sticky Find Torrents CTA).
import { createDetailPage } from "./detail-page.js";

export function createTvDetailPage(context = {}) {
  return createDetailPage({ ...context, mediaType: "tv" });
}
