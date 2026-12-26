// Skeleton placeholders that mirror final layout (poster grid, rows, text).

export function createSkeleton({
  className = "",
  width,
  height,
  radius,
  circle = false,
} = {}) {
  const el = document.createElement("div");
  el.className = `app-skeleton${circle ? " app-skeleton--circle" : ""}${className ? ` ${className}` : ""}`;
  el.setAttribute("aria-hidden", "true");
  if (width !== undefined) el.style.width = typeof width === "number" ? `${width}px` : width;
  if (height !== undefined) el.style.height = typeof height === "number" ? `${height}px` : height;
  if (radius !== undefined) el.style.borderRadius = typeof radius === "number" ? `${radius}px` : radius;
  return el;
}

export function createPosterSkeleton() {
  const card = document.createElement("div");
  card.className = "poster-card poster-card--skeleton";
  card.setAttribute("aria-hidden", "true");
  const poster = createSkeleton({ className: "app-skeleton--poster" });
  const title = createSkeleton({ className: "app-skeleton--title", height: 14, width: "80%" });
  const meta = createSkeleton({ className: "app-skeleton--meta", height: 12, width: "45%" });
  card.append(poster, title, meta);
  return card;
}

export function createPosterGridSkeleton(count = 6) {
  const grid = document.createElement("div");
  grid.className = "poster-grid";
  grid.setAttribute("role", "status");
  grid.setAttribute("aria-label", "Loading posters");
  for (let i = 0; i < count; i += 1) grid.append(createPosterSkeleton());
  return grid;
}

export function createListSkeleton(count = 3) {
  const list = document.createElement("div");
  list.className = "skeleton-list";
  list.setAttribute("role", "status");
  list.setAttribute("aria-label", "Loading");
  for (let i = 0; i < count; i += 1) {
    const row = document.createElement("div");
    row.className = "skeleton-list__row";
    const thumb = createSkeleton({ className: "app-skeleton--thumb" });
    const lines = document.createElement("div");
    lines.className = "skeleton-list__lines";
    lines.append(
      createSkeleton({ height: 14, width: "85%" }),
      createSkeleton({ height: 12, width: "55%" }),
    );
    row.append(thumb, lines);
    list.append(row);
  }
  return list;
}
