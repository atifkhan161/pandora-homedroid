// Native-feeling bottom sheet backed by <dialog>.
// Drag handle/header/body-top swipe, snap points (full / half), velocity
// flick-to-dismiss, proportional backdrop fade, slide-down exit animation,
// calm initial focus, Escape/backdrop close, body scroll lock, and
// keyboard-aware sizing.
import { icon } from "../icons.js";
import { resolveSheetDrag } from "../ux.js";
import { prefersReducedMotion } from "./transitions.js";

let sheetCounter = 0;
const CLOSE_ANIMATION_MS = 220;

export function createBottomSheet({
  title = "",
  content = null,
  snapPoints = ["full"],
  className = "",
  id,
  onClose,
} = {}) {
  const doc = document;
  const sheetId = id ?? `bottom-sheet-${++sheetCounter}`;
  const allowedSnaps = snapPoints.length ? [...snapPoints] : ["full"];

  const dialog = doc.createElement("dialog");
  dialog.className = `bottom-sheet${className ? ` ${className}` : ""}`;
  dialog.id = sheetId;
  dialog.tabIndex = -1;
  dialog.setAttribute("aria-labelledby", `${sheetId}-title`);
  dialog.dataset.snap = allowedSnaps.includes("half") ? "half" : "full";

  const handle = doc.createElement("div");
  handle.className = "bottom-sheet__handle";
  handle.setAttribute("aria-hidden", "true");

  const header = doc.createElement("div");
  header.className = "bottom-sheet__header";

  const titleEl = doc.createElement("h2");
  titleEl.className = "bottom-sheet__title";
  titleEl.id = `${sheetId}-title`;
  titleEl.textContent = title;

  const closeButton = doc.createElement("button");
  closeButton.type = "button";
  closeButton.className = "icon-button bottom-sheet__close";
  closeButton.setAttribute("aria-label", "Close");
  closeButton.innerHTML = icon("x", { size: 20 });

  header.append(titleEl, closeButton);

  const body = doc.createElement("div");
  body.className = "bottom-sheet__body";

  dialog.append(handle, header, body);
  doc.body.append(dialog);

  let lastFocus = null;
  let openState = false;
  let closing = false;
  let closeTimer = null;
  let drag = null;
  let viewport = null;

  function setContent(next) {
    body.replaceChildren();
    if (next === null || next === undefined) return;
    if (typeof next === "string") {
      body.textContent = next;
    } else if (next instanceof Node) {
      body.append(next);
    } else if (Array.isArray(next)) {
      body.append(...next.filter((node) => node instanceof Node));
    }
  }

  function setTitle(next) {
    titleEl.textContent = String(next ?? "");
  }

  function syncViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    dialog.style.setProperty("--sheet-vv-height", `${Math.round(vv.height)}px`);
  }

  function attachViewport() {
    viewport = window.visualViewport ?? null;
    if (!viewport) return;
    syncViewport();
    viewport.addEventListener("resize", syncViewport);
  }

  function detachViewport() {
    if (!viewport) return;
    viewport.removeEventListener("resize", syncViewport);
    viewport = null;
  }

  function setSnap(snap) {
    if (!allowedSnaps.includes(snap)) return;
    dialog.dataset.snap = snap;
  }

  function clearCloseTimer() {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function finalizeClose() {
    clearCloseTimer();
    closing = false;
    openState = false;
    dialog.classList.remove("is-open", "is-dragging", "is-closing");
    dialog.style.transform = "";
    dialog.style.removeProperty("--sheet-backdrop-opacity");
    drag = null;
    detachViewport();
    if (dialog.open) dialog.close();
    if (doc.querySelectorAll("dialog.bottom-sheet[open]").length === 0) {
      doc.documentElement.classList.remove("sheet-open");
    }
    if (lastFocus && typeof lastFocus.focus === "function" && lastFocus.isConnected) {
      lastFocus.focus({ preventScroll: true });
    }
    if (typeof onClose === "function") onClose();
  }

  function open() {
    clearCloseTimer();
    closing = false;
    if (openState) return;
    lastFocus = doc.activeElement;
    doc.documentElement.classList.add("sheet-open");
    if (!dialog.isConnected) doc.body.append(dialog);
    dialog.classList.remove("is-closing");
    dialog.classList.add("is-open");
    dialog.style.transform = "";
    dialog.style.removeProperty("--sheet-backdrop-opacity");
    if (allowedSnaps.includes("half")) setSnap("half");
    else setSnap("full");
    if (!dialog.open) dialog.showModal();
    // Avoid initial focus ring on the circular close button.
    try {
      dialog.focus({ preventScroll: true });
    } catch {
      dialog.focus();
    }
    openState = true;
    attachViewport();
  }

  function close({ immediate = false } = {}) {
    if (!openState || closing) return;
    drag = null;
    dialog.classList.remove("is-dragging");
    if (immediate || prefersReducedMotion()) {
      finalizeClose();
      return;
    }
    closing = true;
    dialog.classList.add("is-closing");
    closeTimer = setTimeout(finalizeClose, CLOSE_ANIMATION_MS);
  }

  function isInteractiveTarget(target) {
    if (!target || typeof target.closest !== "function") return false;
    return Boolean(target.closest("button, a, input, select, textarea, label"));
  }

  function beginDrag(event, source) {
    if (!dialog.open || closing) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (source === "header" && isInteractiveTarget(event.target)) return;
    if (source === "body") {
      if (isInteractiveTarget(event.target)) return;
      if (body.scrollTop > 0) return;
    }
    const now = performance.now ? performance.now() : Date.now();
    drag = {
      pointerId: event.pointerId,
      source,
      active: source !== "body",
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: now,
      velocityY: 0,
      startSnap: dialog.dataset.snap,
    };
    if (drag.active) {
      dialog.classList.add("is-dragging");
      try {
        dialog.setPointerCapture(event.pointerId);
      } catch {
        // pointer capture optional
      }
    }
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (dy > 6 && body.scrollTop <= 0) {
        drag.active = true;
        dialog.classList.add("is-dragging");
        try {
          dialog.setPointerCapture(event.pointerId);
        } catch {
          // optional
        }
      } else if (dy < -4) {
        drag = null;
        return;
      } else {
        return;
      }
    }
    const now = performance.now ? performance.now() : Date.now();
    const dt = now - drag.lastTime;
    if (dt > 0) {
      drag.velocityY = (event.clientY - drag.lastY) / dt;
      drag.lastY = event.clientY;
      drag.lastTime = now;
    }
    const height = dialog.getBoundingClientRect().height || 700;
    const state = resolveSheetDrag({
      dy,
      velocityY: drag.velocityY,
      startSnap: drag.startSnap,
      height,
      allowHalf: allowedSnaps.includes("half"),
    });
    if (state.translateY !== 0) {
      dialog.style.transform = `translateY(${state.translateY}px)`;
    } else {
      dialog.style.transform = "";
    }
    dialog.style.setProperty(
      "--sheet-backdrop-opacity",
      state.backdropOpacity.toFixed(3),
    );
  }

  function finishDrag(event) {
    if (!drag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) {
      return;
    }
    const wasActive = drag.active;
    const startSnap = drag.startSnap;
    const dy = event ? event.clientY - drag.startY : 0;
    const velocityY = drag.velocityY;
    const pointerId = drag.pointerId;
    drag = null;
    dialog.classList.remove("is-dragging");
    try {
      dialog.releasePointerCapture(pointerId);
    } catch {
      // ignore
    }
    if (!wasActive || !event) {
      dialog.style.transform = "";
      dialog.style.removeProperty("--sheet-backdrop-opacity");
      return;
    }

    const height = dialog.getBoundingClientRect().height || 700;
    const state = resolveSheetDrag({
      dy,
      velocityY,
      startSnap,
      height,
      allowHalf: allowedSnaps.includes("half"),
    });

    if (state.outcome === "close") {
      close();
      return;
    }
    dialog.style.transform = "";
    dialog.style.removeProperty("--sheet-backdrop-opacity");
    if (state.outcome === "snap-half") setSnap("half");
    else if (state.outcome === "snap-full") setSnap("full");
  }

  const onHandleDown = (event) => beginDrag(event, "handle");
  const onHeaderDown = (event) => beginDrag(event, "header");
  const onBodyDown = (event) => beginDrag(event, "body");

  handle.addEventListener("pointerdown", onHandleDown);
  header.addEventListener("pointerdown", onHeaderDown);
  body.addEventListener("pointerdown", onBodyDown);
  dialog.addEventListener("pointermove", onPointerMove);
  dialog.addEventListener("pointerup", finishDrag);
  dialog.addEventListener("pointercancel", finishDrag);

  closeButton.addEventListener("click", () => close());

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });

  dialog.addEventListener("close", () => {
    if (openState) finalizeClose();
  });

  setContent(content);

  return {
    element: dialog,
    body,
    open,
    close: () => close(),
    setTitle,
    setContent,
    setSnap,
    isOpen: () => openState,
    destroy() {
      if (openState) finalizeClose();
      clearCloseTimer();
      detachViewport();
      handle.removeEventListener("pointerdown", onHandleDown);
      header.removeEventListener("pointerdown", onHeaderDown);
      body.removeEventListener("pointerdown", onBodyDown);
      dialog.removeEventListener("pointermove", onPointerMove);
      dialog.removeEventListener("pointerup", finishDrag);
      dialog.removeEventListener("pointercancel", finishDrag);
      dialog.remove();
    },
  };
}
