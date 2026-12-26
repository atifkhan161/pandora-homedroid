// Horizontal scroll-snap chip row (filter pills, genres, seasons).
import { haptic } from "./haptics.js";
import { prefersReducedMotion } from "./transitions.js";

export function createChipScroller({
  items = [],
  value,
  onChange,
  label = "Filters",
  className = "",
} = {}) {
  const root = document.createElement("div");
  root.className = `chip-scroller${className ? ` ${className}` : ""}`;
  root.setAttribute("role", "tablist");
  root.setAttribute("aria-label", label);

  const buttons = [];
  let current = items.some((item) => item.value === value)
    ? value
    : (items[0]?.value ?? null);

  function apply() {
    for (const button of buttons) {
      const active = button.dataset.value === current;
      button.setAttribute("aria-selected", String(active));
      button.classList.toggle("is-active", active);
      button.tabIndex = active ? 0 : -1;
    }
  }

  function focusButton(button, { scroll = false } = {}) {
    if (!button) return;
    if (scroll) {
      try {
        button.scrollIntoView({
          inline: "center",
          block: "nearest",
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      } catch {
        // Older engines may not accept options object; ignore.
      }
    }
  }

  function setValue(next, { emit = false, scroll = false } = {}) {
    if (!items.some((item) => item.value === next)) return;
    if (current === next && !scroll) return;
    current = next;
    apply();
    if (scroll) {
      const active = buttons.find((b) => b.dataset.value === current);
      focusButton(active, { scroll: true });
    }
    if (emit && typeof onChange === "function") onChange(current);
  }

  items.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip";
    button.dataset.value = String(item.value);
    button.setAttribute("role", "tab");
    button.textContent = String(item.label ?? item.value);
    button.addEventListener("click", () => {
      if (button.dataset.value === current) {
        focusButton(button, { scroll: true });
        return;
      }
      setValue(button.dataset.value, { emit: true, scroll: true });
      haptic(6);
    });
    button.addEventListener("keydown", (event) => {
      let nextIndex = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % buttons.length;
      else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + buttons.length) % buttons.length;
      } else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = buttons.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      const nextButton = buttons[nextIndex];
      if (!nextButton) return;
      nextButton.focus();
      nextButton.scrollIntoView({ inline: "center", block: "nearest" });
      setValue(nextButton.dataset.value, { emit: true });
    });
    buttons.push(button);
    root.append(button);
  });

  apply();

  return {
    element: root,
    getValue: () => current,
    setValue: (next) => setValue(next, { emit: false, scroll: true }),
  };
}
