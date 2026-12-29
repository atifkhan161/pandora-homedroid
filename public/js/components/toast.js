// Accessible toast notifications rendered into the shell's toast container.
// Caps simultaneously visible toasts at 2 and supports swipe-down dismissal.
import { enqueueToastState } from "../ux.js";
import { prefersReducedMotion } from "./transitions.js";

const MAX_VISIBLE_TOASTS = 2;
let container = null;
let activeQueue = [];
let toastIdCounter = 0;

export function initToasts(element) {
  container = element ?? null;
}

function resolveContainer() {
  if (container && container.isConnected) return container;
  if (typeof document === "undefined") return null;
  container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    container.setAttribute("role", "status");
    container.setAttribute("aria-live", "polite");
    container.setAttribute("aria-atomic", "true");
    document.body.append(container);
  }
  return container;
}

const VARIANTS = new Set(["info", "success", "error"]);

/**
 * Show a toast. Returns a `dismiss()` function.
 */
export function showToast(
  message,
  { type = "info", duration = 3200, actionLabel, onAction } = {},
) {
  const host = resolveContainer();
  if (!host) return { dismiss() {} };

  const id = ++toastIdCounter;
  const variant = VARIANTS.has(type) ? type : "info";
  const toast = document.createElement("div");
  toast.className = `toast toast--${variant}`;
  toast.setAttribute("role", variant === "error" ? "alert" : "status");

  const text = document.createElement("span");
  text.className = "toast__message";
  text.textContent = String(message ?? "");
  toast.append(text);

  let timer = null;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    activeQueue = activeQueue.filter((item) => item.id !== id);
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (prefersReducedMotion()) {
      toast.remove();
      return;
    }
    toast.classList.add("is-leaving");
    const remove = () => toast.remove();
    toast.addEventListener("transitionend", remove, { once: true });
    setTimeout(remove, 220);
  };

  if (actionLabel && typeof onAction === "function") {
    const action = document.createElement("button");
    action.type = "button";
    action.className = "toast__action";
    action.textContent = String(actionLabel);
    action.addEventListener("click", () => {
      onAction();
      dismiss();
    });
    toast.append(action);
  }

  // Swipe-down to dismiss on touch/pointer devices.
  let dragStartY = null;
  let pointerId = null;
  toast.addEventListener("pointerdown", (event) => {
    if (event.target?.closest?.("button")) return;
    dragStartY = event.clientY;
    pointerId = event.pointerId;
    toast.style.transition = "none";
  });
  toast.addEventListener("pointermove", (event) => {
    if (dragStartY === null || event.pointerId !== pointerId) return;
    const dy = Math.max(0, event.clientY - dragStartY);
    toast.style.transform = `translateY(${dy}px)`;
    toast.style.opacity = String(Math.max(0.25, 1 - dy / 100));
  });
  const endSwipe = (event) => {
    if (dragStartY === null || event.pointerId !== pointerId) return;
    const dy = event.clientY - dragStartY;
    dragStartY = null;
    pointerId = null;
    toast.style.transition = "";
    if (dy > 36) {
      dismiss();
    } else {
      toast.style.transform = "";
      toast.style.opacity = "";
    }
  };
  toast.addEventListener("pointerup", endSwipe);
  toast.addEventListener("pointercancel", endSwipe);

  const enqueued = enqueueToastState(
    activeQueue,
    { id, dismiss },
    MAX_VISIBLE_TOASTS,
  );
  activeQueue = enqueued.queue;
  for (const old of enqueued.evicted) {
    old.dismiss();
  }

  host.append(toast);
  if (Number.isFinite(duration) && duration > 0) {
    timer = setTimeout(dismiss, duration);
  }
  return { dismiss };
}
