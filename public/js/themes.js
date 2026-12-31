// Pandora theme registry, resolver, persistence, and live OS watcher.
// Pure ES module — no runtime dependencies, no DOM at import time.

export const THEME_MODE_KEY = "pandora-theme-mode";
export const LEGACY_THEME_KEY = "pandora-theme";
export const THEME_PRESET_KEY = "pandora-theme-preset";

export const THEME_MODES = Object.freeze(["dark", "light", "system"]);
export const DEFAULT_THEME_MODE = "dark";
export const DEFAULT_THEME_PRESET = "default";

const PRESET_DATA = [
  {
    "id": "default",
    "name": "Pandora Default",
    "inspiration": "Inspired by Pandora",
    "radius": "14px",
    "radiusSm": "10px",
    "dark": {
      "bg": "#0b0d12",
      "surface": "#12151d",
      "surface2": "#1a1f2b",
      "surface3": "#232a3a",
      "fg": "#e7e9ee",
      "muted": "#9aa3b2",
      "accent": "#7aa2ff",
      "accentStrong": "#4f7cff",
      "onAccent": "#06101f",
      "headerBg": "rgba(11, 13, 18, 0.82)",
      "barBg": "rgba(11, 13, 18, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f6f7fb",
      "surface": "#ffffff",
      "surface2": "#eef1f7",
      "surface3": "#e2e7f1",
      "fg": "#121622",
      "muted": "#5d6678",
      "accent": "#2f5fe0",
      "accentStrong": "#1f4bd0",
      "onAccent": "#ffffff",
      "headerBg": "rgba(246, 247, 251, 0.84)",
      "barBg": "rgba(246, 247, 251, 0.88)",
      "border": "rgba(18, 22, 34, 0.12)",
      "borderStrong": "rgba(18, 22, 34, 0.22)",
      "backdrop": "rgba(18, 22, 34, 0.42)",
      "shadow": "0 12px 40px rgba(18, 22, 34, 0.18)"
    }
  },
  {
    "id": "netflix",
    "name": "Crimson Cinema",
    "inspiration": "Inspired by Netflix",
    "radius": "8px",
    "radiusSm": "6px",
    "dark": {
      "bg": "#0a0a0a",
      "surface": "#141414",
      "surface2": "#1d1d1d",
      "surface3": "#282828",
      "fg": "#f5f5f5",
      "muted": "#a3a3a3",
      "accent": "#ff4d57",
      "accentStrong": "#fe666f",
      "onAccent": "#140000",
      "headerBg": "rgba(10, 10, 10, 0.82)",
      "barBg": "rgba(10, 10, 10, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#fafafa",
      "surface": "#ffffff",
      "surface2": "#f1f1f1",
      "surface3": "#e5e5e5",
      "fg": "#141414",
      "muted": "#595959",
      "accent": "#c40812",
      "accentStrong": "#aa0a12",
      "onAccent": "#ffffff",
      "headerBg": "rgba(250, 250, 250, 0.84)",
      "barBg": "rgba(250, 250, 250, 0.88)",
      "border": "rgba(20, 20, 20, 0.12)",
      "borderStrong": "rgba(20, 20, 20, 0.22)",
      "backdrop": "rgba(20, 20, 20, 0.42)",
      "shadow": "0 12px 40px rgba(20, 20, 20, 0.18)"
    }
  },
  {
    "id": "prime",
    "name": "Slate Prime",
    "inspiration": "Inspired by Prime Video",
    "radius": "12px",
    "radiusSm": "8px",
    "dark": {
      "bg": "#0f171e",
      "surface": "#1a242f",
      "surface2": "#232c37",
      "surface3": "#2d3741",
      "fg": "#f2f4f8",
      "muted": "#9fb0be",
      "accent": "#00a8e1",
      "accentStrong": "#24b3e4",
      "onAccent": "#041620",
      "headerBg": "rgba(15, 23, 30, 0.82)",
      "barBg": "rgba(15, 23, 30, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f4f8fb",
      "surface": "#ffffff",
      "surface2": "#f1f1f2",
      "surface3": "#e5e5e6",
      "fg": "#0f171e",
      "muted": "#4c5f6e",
      "accent": "#006f99",
      "accentStrong": "#026287",
      "onAccent": "#ffffff",
      "headerBg": "rgba(244, 248, 251, 0.84)",
      "barBg": "rgba(244, 248, 251, 0.88)",
      "border": "rgba(15, 23, 30, 0.12)",
      "borderStrong": "rgba(15, 23, 30, 0.22)",
      "backdrop": "rgba(15, 23, 30, 0.42)",
      "shadow": "0 12px 40px rgba(15, 23, 30, 0.18)"
    }
  },
  {
    "id": "disney",
    "name": "Aurora Navy",
    "inspiration": "Inspired by Disney+",
    "radius": "14px",
    "radiusSm": "10px",
    "dark": {
      "bg": "#040714",
      "surface": "#12182b",
      "surface2": "#1b2133",
      "surface3": "#262c3e",
      "fg": "#f1f4ff",
      "muted": "#9da8c7",
      "accent": "#02d6e8",
      "accentStrong": "#26dbeb",
      "onAccent": "#04101c",
      "headerBg": "rgba(4, 7, 20, 0.82)",
      "barBg": "rgba(4, 7, 20, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f3f6fc",
      "surface": "#ffffff",
      "surface2": "#f0f1f2",
      "surface3": "#e4e5e7",
      "fg": "#0a1024",
      "muted": "#4e5975",
      "accent": "#006c85",
      "accentStrong": "#025e76",
      "onAccent": "#ffffff",
      "headerBg": "rgba(243, 246, 252, 0.84)",
      "barBg": "rgba(243, 246, 252, 0.88)",
      "border": "rgba(10, 16, 36, 0.12)",
      "borderStrong": "rgba(10, 16, 36, 0.22)",
      "backdrop": "rgba(10, 16, 36, 0.42)",
      "shadow": "0 12px 40px rgba(10, 16, 36, 0.18)"
    }
  },
  {
    "id": "max",
    "name": "Royal Velvet",
    "inspiration": "Inspired by Max",
    "radius": "12px",
    "radiusSm": "8px",
    "dark": {
      "bg": "#060710",
      "surface": "#121426",
      "surface2": "#1b1d2f",
      "surface3": "#262839",
      "fg": "#eef1fb",
      "muted": "#9aa4c2",
      "accent": "#71b8f2",
      "accentStrong": "#84c1f3",
      "onAccent": "#06111e",
      "headerBg": "rgba(6, 7, 16, 0.82)",
      "barBg": "rgba(6, 7, 16, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f4f6fc",
      "surface": "#ffffff",
      "surface2": "#f0f1f2",
      "surface3": "#e4e4e6",
      "fg": "#0b0e1e",
      "muted": "#4f5973",
      "accent": "#1f5aa6",
      "accentStrong": "#1c4f92",
      "onAccent": "#ffffff",
      "headerBg": "rgba(244, 246, 252, 0.84)",
      "barBg": "rgba(244, 246, 252, 0.88)",
      "border": "rgba(11, 14, 30, 0.12)",
      "borderStrong": "rgba(11, 14, 30, 0.22)",
      "backdrop": "rgba(11, 14, 30, 0.42)",
      "shadow": "0 12px 40px rgba(11, 14, 30, 0.18)"
    }
  },
  {
    "id": "apple",
    "name": "Cupertino Minimal",
    "inspiration": "Inspired by Apple TV+",
    "radius": "16px",
    "radiusSm": "12px",
    "dark": {
      "bg": "#121212",
      "surface": "#232323",
      "surface2": "#2b2b2b",
      "surface3": "#363636",
      "fg": "#f5f5f7",
      "muted": "#a1a1a6",
      "accent": "#f5f5f7",
      "accentStrong": "#f5f5f7",
      "onAccent": "#121212",
      "headerBg": "rgba(18, 18, 18, 0.82)",
      "barBg": "rgba(18, 18, 18, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f5f5f7",
      "surface": "#ffffff",
      "surface2": "#f1f1f2",
      "surface3": "#e6e6e6",
      "fg": "#1d1d1f",
      "muted": "#5c5c63",
      "accent": "#1d1d1f",
      "accentStrong": "#1d1d1f",
      "onAccent": "#ffffff",
      "headerBg": "rgba(245, 245, 247, 0.84)",
      "barBg": "rgba(245, 245, 247, 0.88)",
      "border": "rgba(29, 29, 31, 0.12)",
      "borderStrong": "rgba(29, 29, 31, 0.22)",
      "backdrop": "rgba(29, 29, 31, 0.42)",
      "shadow": "0 12px 40px rgba(29, 29, 31, 0.18)"
    }
  },
  {
    "id": "hulu",
    "name": "Electric Mint",
    "inspiration": "Inspired by Hulu",
    "radius": "12px",
    "radiusSm": "8px",
    "dark": {
      "bg": "#040405",
      "surface": "#121214",
      "surface2": "#1b1b1d",
      "surface3": "#262628",
      "fg": "#f2f4f3",
      "muted": "#9aa3a0",
      "accent": "#1ce783",
      "accentStrong": "#3ce994",
      "onAccent": "#04160c",
      "headerBg": "rgba(4, 4, 5, 0.82)",
      "barBg": "rgba(4, 4, 5, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f3faf6",
      "surface": "#ffffff",
      "surface2": "#f0f1f1",
      "surface3": "#e4e5e5",
      "fg": "#0b1410",
      "muted": "#4a5e54",
      "accent": "#087f47",
      "accentStrong": "#086f3f",
      "onAccent": "#ffffff",
      "headerBg": "rgba(243, 250, 246, 0.84)",
      "barBg": "rgba(243, 250, 246, 0.88)",
      "border": "rgba(11, 20, 16, 0.12)",
      "borderStrong": "rgba(11, 20, 16, 0.22)",
      "backdrop": "rgba(11, 20, 16, 0.42)",
      "shadow": "0 12px 40px rgba(11, 20, 16, 0.18)"
    }
  },
  {
    "id": "crunchyroll",
    "name": "Amber Anime",
    "inspiration": "Inspired by Crunchyroll",
    "radius": "10px",
    "radiusSm": "8px",
    "dark": {
      "bg": "#111114",
      "surface": "#1d1d22",
      "surface2": "#26262b",
      "surface3": "#303035",
      "fg": "#f5f5f7",
      "muted": "#a3a3ab",
      "accent": "#ff6a14",
      "accentStrong": "#fe7f36",
      "onAccent": "#140800",
      "headerBg": "rgba(17, 17, 20, 0.82)",
      "barBg": "rgba(17, 17, 20, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#fcf7f4",
      "surface": "#ffffff",
      "surface2": "#f1f1f1",
      "surface3": "#e6e5e5",
      "fg": "#1a1412",
      "muted": "#635147",
      "accent": "#bd4100",
      "accentStrong": "#a53a03",
      "onAccent": "#ffffff",
      "headerBg": "rgba(252, 247, 244, 0.84)",
      "barBg": "rgba(252, 247, 244, 0.88)",
      "border": "rgba(26, 20, 18, 0.12)",
      "borderStrong": "rgba(26, 20, 18, 0.22)",
      "backdrop": "rgba(26, 20, 18, 0.42)",
      "shadow": "0 12px 40px rgba(26, 20, 18, 0.18)"
    }
  },
  {
    "id": "paramount",
    "name": "Peak Cobalt",
    "inspiration": "Inspired by Paramount+",
    "radius": "14px",
    "radiusSm": "10px",
    "dark": {
      "bg": "#001a36",
      "surface": "#0e2847",
      "surface2": "#17304e",
      "surface3": "#223a57",
      "fg": "#f0f5fc",
      "muted": "#9cb2cc",
      "accent": "#4f96ff",
      "accentStrong": "#67a4ff",
      "onAccent": "#041022",
      "headerBg": "rgba(0, 26, 54, 0.82)",
      "barBg": "rgba(0, 26, 54, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#f2f6fc",
      "surface": "#ffffff",
      "surface2": "#f0f1f3",
      "surface3": "#e3e6e9",
      "fg": "#001a36",
      "muted": "#465a73",
      "accent": "#0052cc",
      "accentStrong": "#004ab6",
      "onAccent": "#ffffff",
      "headerBg": "rgba(242, 246, 252, 0.84)",
      "barBg": "rgba(242, 246, 252, 0.88)",
      "border": "rgba(0, 26, 54, 0.12)",
      "borderStrong": "rgba(0, 26, 54, 0.22)",
      "backdrop": "rgba(0, 26, 54, 0.42)",
      "shadow": "0 12px 40px rgba(0, 26, 54, 0.18)"
    }
  },
  {
    "id": "plex",
    "name": "Studio Gold",
    "inspiration": "Inspired by Plex",
    "radius": "12px",
    "radiusSm": "8px",
    "dark": {
      "bg": "#0b0b0e",
      "surface": "#16161a",
      "surface2": "#1f1f23",
      "surface3": "#2a2a2e",
      "fg": "#f4f4f5",
      "muted": "#a1a1aa",
      "accent": "#f7c600",
      "accentStrong": "#f7cd25",
      "onAccent": "#141000",
      "headerBg": "rgba(11, 11, 14, 0.82)",
      "barBg": "rgba(11, 11, 14, 0.86)",
      "border": "rgba(255, 255, 255, 0.12)",
      "borderStrong": "rgba(255, 255, 255, 0.2)",
      "backdrop": "rgba(0, 0, 0, 0.58)",
      "shadow": "0 12px 40px rgba(0, 0, 0, 0.45)"
    },
    "light": {
      "bg": "#fbfaf4",
      "surface": "#ffffff",
      "surface2": "#f1f1f1",
      "surface3": "#e5e5e5",
      "fg": "#171510",
      "muted": "#5e5847",
      "accent": "#8a6800",
      "accentStrong": "#795c02",
      "onAccent": "#ffffff",
      "headerBg": "rgba(251, 250, 244, 0.84)",
      "barBg": "rgba(251, 250, 244, 0.88)",
      "border": "rgba(23, 21, 16, 0.12)",
      "borderStrong": "rgba(23, 21, 16, 0.22)",
      "backdrop": "rgba(23, 21, 16, 0.42)",
      "shadow": "0 12px 40px rgba(23, 21, 16, 0.18)"
    }
  }
];

function freezePalette(palette) {
  return Object.freeze({ ...palette });
}

export const THEME_PRESETS = Object.freeze(
  PRESET_DATA.map((preset) =>
    Object.freeze({
      ...preset,
      dark: freezePalette(preset.dark),
      light: freezePalette(preset.light),
    }),
  ),
);

function parseHex(hex) {
  if (typeof hex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex(channels) {
  return (
    "#" +
    channels
      .map((channel) => {
        const clamped = Math.max(0, Math.min(255, Math.round(channel)));
        return clamped.toString(16).padStart(2, "0");
      })
      .join("")
  );
}

export function mixHex(hexA, hexB, weight = 0.5) {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  if (!a || !b) return hexA;
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  return toHex([
    a[0] * (1 - w) + b[0] * w,
    a[1] * (1 - w) + b[1] * w,
    a[2] * (1 - w) + b[2] * w,
  ]);
}

function relativeLuminance(hex) {
  const channels = parseHex(hex);
  if (!channels) return 0;
  const [r, g, b] = channels.map((value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA, hexB) {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function resolveThemeMode(raw) {
  return raw === "light" || raw === "system" || raw === "dark" ? raw : DEFAULT_THEME_MODE;
}

export function resolveThemePreset(raw) {
  if (typeof raw === "string" && THEME_PRESETS.some((preset) => preset.id === raw)) {
    return raw;
  }
  return DEFAULT_THEME_PRESET;
}

export function getThemePreset(id) {
  const resolved = resolveThemePreset(id);
  return THEME_PRESETS.find((preset) => preset.id === resolved) ?? THEME_PRESETS[0];
}

export function resolveEffectiveTheme({ mode, preset, prefersLight } = {}) {
  const resolvedMode = resolveThemeMode(mode);
  const resolvedPreset = resolveThemePreset(preset);
  const themePreset = getThemePreset(resolvedPreset);
  const polarity =
    resolvedMode === "system" ? (prefersLight ? "light" : "dark") : resolvedMode;
  const palette = polarity === "light" ? themePreset.light : themePreset.dark;
  return {
    mode: resolvedMode,
    polarity,
    preset: resolvedPreset,
    palette,
    themeColor: palette.bg,
  };
}

function defaultStorage() {
  try {
    return typeof globalThis !== "undefined" ? globalThis.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function safeGet(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== "function") return null;
    const value = storage.getItem(key);
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

function safeSet(storage, key, value) {
  try {
    if (!storage || typeof storage.setItem !== "function") return;
    storage.setItem(key, value);
  } catch {
    // Private mode / quota errors: caller still gets resolved prefs.
  }
}

export function readStoredThemePrefs(storage = defaultStorage()) {
  let rawMode = null;
  let rawPreset = null;
  try {
    rawMode =
      (storage && typeof storage.getItem === "function"
        ? storage.getItem(THEME_MODE_KEY) || storage.getItem(LEGACY_THEME_KEY)
        : null) ?? null;
    rawPreset =
      (storage && typeof storage.getItem === "function"
        ? storage.getItem(THEME_PRESET_KEY)
        : null) ?? null;
  } catch {
    rawMode = null;
    rawPreset = null;
  }
  return {
    mode: resolveThemeMode(rawMode),
    preset: resolveThemePreset(rawPreset),
  };
}

export function saveThemePrefs(patch = {}, storage = defaultStorage()) {
  const current = readStoredThemePrefs(storage);
  const nextMode = resolveThemeMode(
    patch && Object.prototype.hasOwnProperty.call(patch, "mode")
      ? patch.mode
      : current.mode,
  );
  const nextPreset = resolveThemePreset(
    patch && Object.prototype.hasOwnProperty.call(patch, "preset")
      ? patch.preset
      : current.preset,
  );
  safeSet(storage, THEME_MODE_KEY, nextMode);
  safeSet(storage, THEME_PRESET_KEY, nextPreset);
  return { mode: nextMode, preset: nextPreset };
}

function prefersLightFrom(win) {
  try {
    return Boolean(
      win && typeof win.matchMedia === "function"
        ? win.matchMedia("(prefers-color-scheme: light)")?.matches
        : false,
    );
  } catch {
    return false;
  }
}

export function applyThemePrefs(prefs = {}, { doc, win } = {}) {
  const d = doc ?? (typeof document !== "undefined" ? document : null);
  const w = win ?? (typeof window !== "undefined" ? window : null);
  const effective = resolveEffectiveTheme({
    mode: prefs.mode,
    preset: prefs.preset,
    prefersLight: prefersLightFrom(w),
  });
  if (d && d.documentElement) {
    const root = d.documentElement;
    if (root.classList) {
      root.classList.toggle("dark", effective.polarity === "dark");
      root.classList.toggle("light", effective.polarity === "light");
    }
    if (root.dataset) {
      root.dataset.theme = effective.polarity;
      root.dataset.themePreset = effective.preset;
    }
    const meta =
      typeof d.querySelector === "function"
        ? d.querySelector('meta[name="theme-color"]')
        : null;
    if (meta && typeof meta.setAttribute === "function") {
      meta.setAttribute("content", effective.themeColor);
    }
  }
  return effective;
}

export function watchSystemTheme({ doc, win, storage } = {}) {
  const d = doc ?? (typeof document !== "undefined" ? document : null);
  const w = win ?? (typeof window !== "undefined" ? window : null);
  if (!w || typeof w.matchMedia !== "function") return () => {};
  const media = w.matchMedia("(prefers-color-scheme: light)");
  if (!media) return () => {};
  const handler = () => {
    const prefs = readStoredThemePrefs(storage ?? defaultStorage());
    if (prefs.mode === "system") applyThemePrefs(prefs, { doc: d, win: w });
  };
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    try {
      if (typeof media.removeEventListener === "function") {
        media.removeEventListener("change", handler);
      } else if (typeof media.removeListener === "function") {
        media.removeListener(handler);
      }
    } catch {
      // Ignore teardown failures.
    }
  };
  try {
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", handler);
    } else if (typeof media.addListener === "function") {
      media.addListener(handler);
    }
  } catch {
    return () => {};
  }
  handler();
  return remove;
}

export function shouldShowThemeReset(prefs = {}) {
  const mode = resolveThemeMode(prefs.mode);
  const preset = resolveThemePreset(prefs.preset);
  return mode !== DEFAULT_THEME_MODE || preset !== DEFAULT_THEME_PRESET;
}

export function nextPresetIndex(currentIndex, key, total = THEME_PRESETS.length, columns = 2) {
  const count = Math.max(1, Math.trunc(Number(total) || THEME_PRESETS.length));
  const base = ((Math.trunc(Number(currentIndex) || 0) % count) + count) % count;
  const step = Math.max(1, Math.trunc(Number(columns) || 2));
  let next = base;
  if (key === "ArrowRight") next = base + 1;
  else if (key === "ArrowLeft") next = base - 1;
  else if (key === "ArrowDown") next = base + step;
  else if (key === "ArrowUp") next = base - step;
  else if (key === "Home") next = 0;
  else if (key === "End") next = count - 1;
  return ((next % count) + count) % count;
}
