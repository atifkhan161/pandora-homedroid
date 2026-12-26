// View Transitions wrapper with direction + reduced-motion fallback.

export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function supportsViewTransitions() {
  return (
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function"
  );
}

/**
 * Run a DOM update inside a View Transition when supported and allowed.
 * Always returns the update's result; never throws because transitions are
 * unavailable or reduced motion is requested.
 */
export async function runViewTransition(
  update,
  { direction = "none" } = {},
) {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  if (!root) return update();

  const previousDirection = root.dataset.navDirection;
  if (direction && direction !== "none") {
    root.dataset.navDirection = direction;
  } else {
    delete root.dataset.navDirection;
  }

  const cleanup = () => {
    if (previousDirection) root.dataset.navDirection = previousDirection;
    else delete root.dataset.navDirection;
  };

  if (!supportsViewTransitions() || prefersReducedMotion()) {
    try {
      return await update();
    } finally {
      cleanup();
    }
  }

  let result;
  try {
    const transition = document.startViewTransition(() => {
      result = update();
      return result;
    });
    await transition.finished.catch(() => {});
    cleanup();
    return result;
  } catch (err) {
    cleanup();
    if (result === undefined) {
      return update();
    }
    throw err;
  }
}

/**
 * Run an update with an explicit fade/scale name hook for shared-element
 * transitions (e.g. poster -> detail hero). Falls back instantly.
 */
export function withViewTransitionName(element, name) {
  if (!element || !name) return () => {};
  const previous = element.style.viewTransitionName;
  try {
    element.style.viewTransitionName = name;
  } catch {
    // ignore unsupported style mutation
  }
  return () => {
    try {
      element.style.viewTransitionName = previous;
    } catch {
      // ignore
    }
  };
}
