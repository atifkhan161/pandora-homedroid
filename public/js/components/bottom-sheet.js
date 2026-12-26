// Native-feeling bottom sheet backed by <dialog>.
// Drag handle, snap points (full / half), swipe-to-dismiss, focus trap,
// Escape/backdrop close, body scroll lock, and keyboard-aware sizing.
import { icon } from "../icons.js";

let sheetCounter = 0;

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

  function open() {
    if (openState) return;
    lastFocus = doc.activeElement;
    doc.documentElement.classList.add("sheet-open");
    if (!dialog.isConnected) doc.body.append(dialog);
    dialog.classList.add("is-open");
    dialog.style.transform = "";
    if (allowedSnaps.includes("half")) setSnap("half");
    else setSnap("full");
    if (!dialog.open) dialog.showModal();
    openState = true;
    attachViewport();
  }

  function close() {
    if (!openState) return;
    openState = false;
    dialog.classList.remove("is-open", "is-dragging");
    dialog.style.transform = "";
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

  function onPointerDown(event) {
    if (!dialog.open) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startSnap: dialog.dataset.snap,
    };
    dialog.classList.add("is-dragging");
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture optional
    }
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dy = event.clientY - drag.startY;
    let translate = 0;
    if (drag.startSnap === "full") {
      if (allowedSnaps.includes("half") && dy < 0) translate = dy * 0.35;
      else translate = Math.max(0, dy);
    } else {
      translate = dy < 0 ? dy * 0.5 : Math.max(0, dy);
    }
    if (translate !== 0) {
      dialog.style.transform = `translateY(${translate}px)`;
    } else {
      dialog.style.transform = "";
    }
  }

  function finishDrag(event) {
    if (!drag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) {
      return;
    }
    const startSnap = drag.startSnap;
    const dy = event ? event.clientY - drag.startY : 0;
    const pointerId = drag.pointerId;
    drag = null;
    dialog.classList.remove("is-dragging");
    dialog.style.transform = "";
    try {
      handle.releasePointerCapture(pointerId);
    } catch {
      // ignore
    }
    if (!event) return;

    const halfAllowed = allowedSnaps.includes("half");
    const height = dialog.getBoundingClientRect().height || 1;
    if (startSnap === "full") {
      if (dy > Math.min(140, height * 0.28)) {
        if (halfAllowed) setSnap("half");
        else close();
      }
    } else if (startSnap === "half") {
      if (dy > 100) close();
      else if (dy < -60) setSnap("full");
      else setSnap("half");
    }
  }

  handle.addEventListener("pointerdown", onPointerDown);
  handle.addEventListener("pointermove", onPointerMove);
  handle.addEventListener("pointerup", finishDrag);
  handle.addEventListener("pointercancel", finishDrag);

  closeButton.addEventListener("click", close);

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });

  dialog.addEventListener("close", () => {
    if (openState) close();
  });

  setContent(content);

  return {
    element: dialog,
    body,
    open,
    close,
    setTitle,
    setContent,
    setSnap,
    isOpen: () => openState,
    destroy() {
      if (openState) close();
      detachViewport();
      handle.removeEventListener("pointerdown", onPointerDown);
      handle.removeEventListener("pointermove", onPointerMove);
      handle.removeEventListener("pointerup", finishDrag);
      handle.removeEventListener("pointercancel", finishDrag);
      dialog.remove();
    },
  };
}
