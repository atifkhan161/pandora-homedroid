// Large-title collapsing header with optional back button and action slot.
import { icon } from "../icons.js";
import { haptic } from "./haptics.js";

export function createAppHeader({
  title = "Pandora",
  back = false,
  onBack,
  actions = null,
} = {}) {
  const header = document.createElement("header");
  header.className = "app-header";
  header.dataset.collapsed = "false";

  const compact = document.createElement("div");
  compact.className = "app-header__compact";

  const backButton = document.createElement("button");
  backButton.type = "button";
  backButton.className = "icon-button app-header__back";
  backButton.setAttribute("aria-label", "Back");
  backButton.innerHTML = icon("chevron-left", { size: 24 });
  backButton.hidden = !back;

  const compactTitle = document.createElement("span");
  compactTitle.className = "app-header__compact-title";

  const actionsHost = document.createElement("div");
  actionsHost.className = "app-header__actions";

  compact.append(backButton, compactTitle, actionsHost);

  const large = document.createElement("div");
  large.className = "app-header__large";
  const titleEl = document.createElement("h1");
  titleEl.className = "app-header__title";
  large.append(titleEl);

  header.append(compact, large);

  let raf = 0;
  function updateCollapsed() {
    raf = 0;
    const collapsed = (window.scrollY || 0) > 32;
    header.dataset.collapsed = String(collapsed);
  }
  function onScroll() {
    if (raf) return;
    raf = requestAnimationFrame(updateCollapsed);
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  function setTitle(next) {
    const value = String(next ?? "Pandora");
    titleEl.textContent = value;
    compactTitle.textContent = value;
  }

  function setBack(next) {
    const show = Boolean(next);
    backButton.hidden = !show;
    header.classList.toggle("has-back", show);
  }

  function setActions(next) {
    actionsHost.replaceChildren();
    if (!next) return;
    if (next instanceof Node) actionsHost.append(next);
    else if (Array.isArray(next)) {
      actionsHost.append(...next.filter((node) => node instanceof Node));
    }
  }

  backButton.addEventListener("click", () => {
    haptic(6);
    if (typeof onBack === "function") onBack();
    else window.history.back();
  });

  setTitle(title);
  setBack(back);
  setActions(actions);

  return {
    element: header,
    setTitle,
    setBack,
    setActions,
    destroy() {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    },
  };
}
