// Reusable 44x44 bookmark toggle button with accessible pressed/busy state.
import { iconElement } from "../icons.js";
import { createToggleState } from "../watchlist.js";
import { haptic } from "./haptics.js";

function labelFor(state, title) {
  if (state.pending) {
    const removing = state.previousSaved === true;
    return removing
      ? `Removing ${title} from watchlist`
      : `Adding ${title} to watchlist`;
  }
  return state.saved
    ? `Remove ${title} from watchlist`
    : `Add ${title} to watchlist`;
}

export function createBookmarkButton({
  title = "this title",
  state,
  onToggle,
  className = "",
} = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `bookmark-button${className ? ` ${className}` : ""}`;
  let currentState = state ?? createToggleState();

  function render() {
    const saved = Boolean(currentState.saved);
    const pending = Boolean(currentState.pending);
    const label = labelFor(currentState, title);
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(saved));
    button.setAttribute("aria-busy", String(pending));
    button.disabled = pending;
    button.dataset.saved = String(saved);
    button.dataset.pending = String(pending);
    button.title = label;

    const iconNode = iconElement(saved ? "bookmark-check" : "bookmark", {
      size: 22,
    });
    if (iconNode) {
      if (pending) iconNode.classList.add("bookmark-button__spinner");
      button.replaceChildren(iconNode);
    }
  }

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (currentState.pending) return;
    haptic(8);
    if (typeof onToggle === "function") onToggle();
  });

  function update(nextState) {
    currentState = nextState ?? createToggleState();
    render();
  }

  render();

  return {
    element: button,
    update,
    get state() {
      return currentState;
    },
  };
}
