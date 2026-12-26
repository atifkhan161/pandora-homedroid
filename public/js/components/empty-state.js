// Empty-state panel with icon, heading, description and optional action link.
import { iconElement } from "../icons.js";

export function createEmptyState({ iconName, heading, description, link } = {}) {
  const panel = document.createElement("div");
  panel.className = "empty-state";

  const iconWrap = document.createElement("div");
  iconWrap.className = "empty-state__icon";
  const iconNode = iconElement(iconName ?? "info", { size: 28 });
  if (iconNode) iconWrap.append(iconNode);

  const title = document.createElement("h2");
  title.className = "empty-state__title";
  title.textContent = heading ?? "";

  const text = document.createElement("p");
  text.className = "empty-state__text text-muted";
  text.textContent = description ?? "";

  panel.append(iconWrap, title, text);

  if (link) {
    const anchor = document.createElement("a");
    anchor.className = "btn";
    anchor.href = link.href;
    anchor.textContent = link.label;
    panel.append(anchor);
  }
  return panel;
}
