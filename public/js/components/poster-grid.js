// 2-column poster grid built from poster cards.
import { createPosterCard } from "./poster-card.js";

export function createPosterGrid(
  items = [],
  { mediaType = "movie", eagerCount = 2, onItemSelect } = {},
) {
  const grid = document.createElement("div");
  grid.className = "poster-grid";
  items.forEach((item, index) => {
    grid.append(
      createPosterCard(item, {
        mediaType,
        eager: index < eagerCount,
        onSelect: onItemSelect,
      }),
    );
  });
  return grid;
}
