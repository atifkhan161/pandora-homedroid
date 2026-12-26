// TV browse page (filters, Discover sheet, poster grid, infinite scroll).
import { createBrowsePage } from "./browse.js";

export function createTvPage(context = {}) {
  return createBrowsePage({ ...context, type: "tv" });
}
