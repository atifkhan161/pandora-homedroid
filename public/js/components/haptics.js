// Light haptics. Android Chrome vibrates; iOS ignores safely.
import { prefersReducedMotion } from "./transitions.js";

export function haptic(pattern = 8) {
  if (typeof navigator === "undefined") return false;
  if (typeof navigator.vibrate !== "function") return false;
  if (prefersReducedMotion()) return false;
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}

export function tapHaptic() {
  return haptic(8);
}
