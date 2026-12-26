// Movies browse page (filters, Discover sheet, poster grid, infinite scroll).
import { createBrowsePage } from "./browse.js";

export function createMoviesPage(context = {}) {
  return createBrowsePage({ ...context, type: "movie" });
}
