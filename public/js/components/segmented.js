// iOS-style segmented control (accessible radio group, 44px targets).
import { haptic } from "./haptics.js";

export function createSegmented({
  options = [],
  value,
  onChange,
  label = "View",
  className = "",
} = {}) {
  const root = document.createElement("div");
  root.className = `segmented${className ? ` ${className}` : ""}`;
  root.setAttribute("role", "radiogroup");
  if (label) root.setAttribute("aria-label", label);

  const buttons = [];
  let current = options.some((opt) => opt.value === value)
    ? value
    : (options[0]?.value ?? null);

  function apply() {
    for (const button of buttons) {
      const active = button.dataset.value === current;
      button.setAttribute("aria-checked", String(active));
      button.classList.toggle("is-active", active);
      button.tabIndex = active ? 0 : -1;
    }
  }

  function setValue(next, { emit = false } = {}) {
    if (!options.some((opt) => opt.value === next)) return;
    if (current === next) return;
    current = next;
    apply();
    if (emit && typeof onChange === "function") onChange(current);
  }

  function handleKeydown(event, index) {
    let nextIndex = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % buttons.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + buttons.length) % buttons.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = buttons.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextButton = buttons[nextIndex];
    if (!nextButton) return;
    nextButton.focus();
    setValue(nextButton.dataset.value, { emit: true });
    haptic(6);
  }

  options.forEach((opt, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "segmented__item";
    button.dataset.value = String(opt.value);
    button.setAttribute("role", "radio");
    button.textContent = String(opt.label ?? opt.value);
    button.addEventListener("click", () => {
      if (button.dataset.value === current) return;
      setValue(button.dataset.value, { emit: true });
      haptic(6);
    });
    button.addEventListener("keydown", (event) => handleKeydown(event, index));
    buttons.push(button);
    root.append(button);
  });

  apply();

  return {
    element: root,
    getValue: () => current,
    setValue: (next) => setValue(next, { emit: false }),
    setLabel: (targetValue, nextLabel) => {
      const btn = buttons.find((b) => b.dataset.value === String(targetValue));
      if (btn) btn.textContent = String(nextLabel ?? targetValue);
    },
  };
}
