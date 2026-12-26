// Accessible toast notifications rendered into the shell's toast container.

let container = null;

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

  const variant = VARIANTS.has(type) ? type : "info";
  const toast = document.createElement("div");
  toast.className = `toast toast--${variant}`;
  toast.setAttribute("role", variant === "error" ? "alert" : "status");

  const text = document.createElement("span");
  text.className = "toast__message";
  text.textContent = String(message ?? "");
  toast.append(text);

  let timer = null;
  const dismiss = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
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

  host.append(toast);
  if (Number.isFinite(duration) && duration > 0) {
    timer = setTimeout(dismiss, duration);
  }
  return { dismiss };
}
