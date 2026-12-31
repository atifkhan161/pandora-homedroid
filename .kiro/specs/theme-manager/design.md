# Design Document

## Overview

The **Theme Manager** upgrades Pandora HomeDroid's existing `Dark / Light / System` appearance toggle in `/settings` into a complete, zero-dependency theming system featuring **10 curated themes inspired by major OTT streaming platforms**. Because Pandora already drives every screen, card, sheet, header, and tab bar through `--app-*` CSS custom properties in `public/css/app.css`, adding a dedicated registry (`public/js/themes.js`) and preset stylesheet (`public/css/themes.css`) re-skins the entire application instantly without modifying individual page modules.

Key design decisions:
- **Dual polarity per preset**: Every OTT theme ships both a signature **dark** palette and a harmonized **light** palette so toggling `Dark ↔ Light ↔ System` always produces legible, high-contrast surfaces (`>= 4.5:1` WCAG AA across all text, accent-as-text, and on-accent pairs) while preserving the user's chosen OTT accent identity.
- **Zero-flash pre-paint**: `public/index.html` runs a small synchronous inline script before paint reading `pandora-theme-mode` (falling back to legacy `pandora-theme`) and `pandora-theme-preset`, matching an inline `theme-color` map guarded by automated parity test `CP70`.
- **Device-local persistence**: Theme mode and preset remain strictly in `localStorage` and never dirty the Settings credential Save bar (`isSettingsDirty`) or send requests to `/api/settings`.
- **Original aesthetic inspiration**: Presets are labeled with evocative names (*Crimson Cinema*, *Slate Prime*, *Aurora Navy*, etc.) and *"Inspired by …"* captions without third-party logos or trademarked assets.
- **Default preset preserves the existing look exactly**: `default` tokens equal the current `public/css/app.css` dark/light values (including `--app-radius-sm: 10px` and base `--app-accent-strong`).

## Architecture

```mermaid
flowchart LR
  subgraph Storage["Device localStorage"]
    M["pandora-theme-mode (legacy: pandora-theme)"]
    P["pandora-theme-preset"]
  end

  subgraph Boot["Initial Paint (public/index.html)"]
    IP["Inline Pre-Paint Script"]
    MC["meta[name=theme-color]"]
  end

  subgraph Runtime["Vanilla ES Modules"]
    TM["public/js/themes.js (registry + resolver + watcher)"]
    APP["public/js/app.js (watchSystemTheme)"]
    SET["public/js/pages/settings.js (Appearance card)"]
  end

  subgraph CSS["Stylesheets"]
    AC["public/css/app.css (base tokens)"]
    TC["public/css/themes.css (10 OTT dark/light presets)"]
  end

  M --> IP
  P --> IP
  IP -->|"html.dark|light, data-theme, data-theme-preset"| CSS
  IP --> MC
  APP --> TM
  SET --> TM
  TM --> M
  TM --> P
  TM --> MC
  TM -->|"html.dark|light, data-theme, data-theme-preset"| CSS
```

```mermaid
sequenceDiagram
  participant User
  participant Settings as /settings (Appearance card)
  participant Themes as public/js/themes.js
  participant DOM as documentElement + meta[theme-color]
  participant LS as localStorage

  User->>Settings: Tap "Crimson Cinema" preset card
  Settings->>Themes: saveThemePrefs({ preset: "netflix" })
  Themes->>LS: setItem("pandora-theme-preset", "netflix")
  Themes->>DOM: Set data-theme-preset="netflix", meta theme-color="#0a0a0a"
  DOM-->>User: Instant re-skin via public/css/themes.css (no reload, no API call)
  User->>Settings: Toggle Mode → "Light"
  Settings->>Themes: saveThemePrefs({ mode: "light" })
  Themes->>LS: setItem("pandora-theme-mode", "light")
  Themes->>DOM: Switch html.light, meta theme-color="#fafafa"
  DOM-->>User: Crisp light canvas with #c40812 crimson accent
```

## Components and Interfaces

### Pure Registry & Helpers: `public/js/themes.js` (new)

- **Storage keys:**
  - `THEME_MODE_KEY = "pandora-theme-mode"`
  - `LEGACY_THEME_KEY = "pandora-theme"`
  - `THEME_PRESET_KEY = "pandora-theme-preset"`
- **Constants:**
  - `THEME_MODES = Object.freeze(["dark", "light", "system"])`
  - `DEFAULT_THEME_MODE = "dark"`
  - `DEFAULT_THEME_PRESET = "default"`
  - `THEME_PRESETS` — frozen array of 10 preset objects (see Data Models below), each with all 15 palette tokens (9 opaque hex + 6 translucent/shadow strings) for both polarities, plus `radius` and `radiusSm`.
- **Functions:**
  - `contrastRatio(hexA, hexB): number` — pure WCAG 2.1 relative-luminance contrast helper used by property tests (`CP68`).
  - `mixHex(hexA, hexB, weight): string` — sRGB channel mix `round(a*(1-w)+b*w)`, lowercase `#rrggbb`; used to derive surface/accent-strong tokens consistently.
  - `resolveThemeMode(raw): "dark" | "light" | "system"` — returns valid mode or `"dark"`.
  - `resolveThemePreset(raw): string` — returns matching preset `id` or `"default"`.
  - `getThemePreset(id): ThemePreset` — returns preset object (falls back to `default`).
  - `resolveEffectiveTheme({ mode, preset, prefersLight }): { mode, polarity, preset, palette, themeColor }` — resolves `"system"` polarity via `prefersLight` while keeping `preset`; `polarity` is `"dark" | "light"`, `mode` is the requested mode, `themeColor === palette.bg`.
  - `readStoredThemePrefs(storage?): { mode, preset }` — reads `THEME_MODE_KEY` (falling back to `LEGACY_THEME_KEY`) and `THEME_PRESET_KEY` safely.
  - `saveThemePrefs(patch, storage?): { mode, preset }` — merges patch, validates via resolvers, writes `THEME_MODE_KEY` and `THEME_PRESET_KEY` safely (swallowing private-mode errors); returns the resolved prefs so the caller can apply them for the current view even if storage threw.
  - `applyThemePrefs(prefs, { doc, win }?): EffectiveTheme` — toggles `html.dark`/`html.light`, sets `html.dataset.theme` to the **effective polarity** (`"dark" | "light"`, never `"system"`), sets `html.dataset.themePreset` to the resolved preset id, and updates `meta[name="theme-color"]` to `palette.bg`; missing meta is skipped silently.
  - `watchSystemTheme({ doc, win, storage }?): () => void` — attaches a `matchMedia("(prefers-color-scheme: light)")` change listener (via `addEventListener("change")`, falling back to legacy `addListener` when absent) that re-applies stored prefs whenever the current mode is `"system"`; returns an unsubscribe function (removes whichever method was used). Missing `matchMedia` returns a no-op unsubscribe.
  - `shouldShowThemeReset(prefs): boolean` — true iff `mode !== "dark" || preset !== "default"`.
  - `nextPresetIndex(currentIndex, key, total, columns = 2): number` — pure keyboard model for the preset grid: ArrowRight `+1`, ArrowLeft `-1`, ArrowDown `+columns`, ArrowUp `-columns` (all modulo `total`), Home `0`, End `total - 1`, any other key returns `currentIndex`.

### Stylesheet: `public/css/themes.css` (new)

Linked in `public/index.html` immediately after `/css/app.css`. Defines for every preset id (`default` included) both `html.dark[data-theme-preset="<id>"]` and `html.light[data-theme-preset="<id>"]` overriding all 15 palette tokens: `--app-bg`, `--app-surface`, `--app-surface-2`, `--app-surface-3`, `--app-fg`, `--app-muted`, `--app-accent`, `--app-accent-strong`, `--app-on-accent`, `--app-header-bg`, `--app-bar-bg`, `--app-border`, `--app-border-strong`, `--app-backdrop`, `--app-shadow`, plus `--app-radius` and `--app-radius-sm`. Values MUST match `THEME_PRESETS` exactly (enforced by `CP70`). Semantic status tokens (`--app-danger`, `--app-success`, `--app-warning`) and layout tokens (`--app-gutter`, `--app-header-compact`, `--app-tab-height`, `--app-font`, `--app-ease-spring`) stay inherited from `public/css/app.css` polarity bases.

Swatch gallery styles for `/settings`:
- `.theme-grid`: 2 columns below `600 px` (including all `360–430 px` phone widths), 3 columns at `>= 600 px`, 5 columns at `>= 1024 px`, zero horizontal overflow.
- `.theme-card`: `role="radio"`, `min-height: 88px` (`>= 44×44 px`), subtle active accent border + check badge, mini preview strip (bg, surface, accent pill, rounded corner hint), preset title, `"Inspired by …"` muted caption.
- `.theme-actions`: right-aligned `"Reset to default"` button (`>= 44×44 px`) shown only when `shouldShowThemeReset(prefs)` is true.
- `@media (prefers-reduced-motion: reduce)` neutralizes all card press/border/color transitions.

### Inline Pre-Paint Script: `public/index.html` (updated)

- Links `<link rel="stylesheet" href="/css/themes.css" />` after `/css/app.css`.
- Compact inline map `THEME_COLORS = { default: ["#0b0d12","#f6f7fb"], netflix: ["#0a0a0a","#fafafa"], ... }` mapping each preset ID to `[darkBg, lightBg]`.
- Reads `pandora-theme-mode` (fallback `pandora-theme`) and `pandora-theme-preset`, resolves preset (unknown → `default`), resolves polarity against `matchMedia("(prefers-color-scheme: light)")`, sets `html.dark`/`html.light`, `dataset.theme` (effective polarity), `dataset.themePreset`, and `<meta name="theme-color">` to the matching `THEME_COLORS` entry. Wrapped in `try/catch` for restricted storage contexts, falling back to `default` dark mode with `#0b0d12` theme-color.

### App Bootstrap & Settings Page

- **`public/js/app.js`**: Imports `watchSystemTheme` from `./themes.js` and activates it during `boot()` so OS dark/light switches update Pandora live when mode is `"system"`.
- **`public/js/pages/settings.js`**:
  - Replaces inline `THEME_STORAGE_KEY`/`storedTheme`/`resolveTheme`/`applyTheme` helpers with imports from `../themes.js`.
  - Upgrades the **Appearance** card to render:
    1. `Dark` / `Light` / `System` segmented control (`createSegmented`). `createSegmented` already fires `haptic(6)` on user changes, so the mode `onChange` MUST NOT add a second haptic; it only saves + applies.
    2. Accessible theme preset gallery (`role="radiogroup"`, `aria-label="Theme preset"`) with roving `tabindex` (`0` on active card, `-1` on others), Arrow Left/Right/Up/Down, Home, and End keyboard navigation via `nextPresetIndex`; selection follows focus (moving with arrows selects, applies, persists, and fires one `haptic(6)`).
    3. `"Reset to default"` button in the card, visible per `shouldShowThemeReset(prefs)`, applying mode `"dark"` and preset `"default"` immediately and persisting. It is distinct from the credential Save bar's `Reset` button and never affects `isSettingsDirty`.
  - Never touches `formValues`, `clearFlags`, or `isSettingsDirty`; the theme handlers never reference `/api/settings`.

### Service Worker: `public/sw.js` (updated)

- Add `"/css/themes.css"` and `"/js/themes.js"` to `APP_SHELL`.
- Bump `VERSION` from `"pandora-v15"` to `"pandora-v16"`.

## Data Models

### `ThemePalette` & `ThemePreset`

```ts
export interface ThemePalette {
  bg: string;           // #rrggbb — also drives <meta name="theme-color">
  surface: string;      // #rrggbb
  surface2: string;     // #rrggbb
  surface3: string;     // #rrggbb
  fg: string;           // #rrggbb
  muted: string;        // #rrggbb
  accent: string;       // #rrggbb — used both as text color and accent background
  accentStrong: string; // #rrggbb
  onAccent: string;     // #rrggbb
  headerBg: string;     // rgba(...)
  barBg: string;        // rgba(...)
  border: string;       // rgba(...)
  borderStrong: string; // rgba(...)
  backdrop: string;     // rgba(...)
  shadow: string;       // CSS box-shadow
}

export interface ThemePreset {
  id: string;
  name: string;
  inspiration: string;  // e.g. "Inspired by Netflix"
  radius: string;       // e.g. "8px"
  radiusSm: string;     // e.g. "6px"
  dark: ThemePalette;
  light: ThemePalette;
}
```

### Curated OTT Theme Matrix (WCAG AA `>= 4.5:1` Verified)

Palette values use `mixHex(accent, fg, 0.15)` for `accentStrong` (except `default`, which keeps the existing base tokens `#4f7cff` dark / `#1f4bd0` light), `mixHex(surface, fg, 0.04)` dark / `0.06` light for `surface2`, and `mixHex(surface, fg, 0.09)` dark / `0.11` light for `surface3` (except `default`, which keeps the existing `public/css/app.css` values). Values below are the canonical literals frozen into `THEME_PRESETS`.

**Dark palettes**

| ID | bg | surface | surface2 | surface3 | fg | muted | accent | accentStrong | onAccent |
|---|---|---|---|---|---|---|---|---|---|
| `default` | `#0b0d12` | `#12151d` | `#1a1f2b` | `#232a3a` | `#e7e9ee` | `#9aa3b2` | `#7aa2ff` | `#4f7cff` | `#06101f` |
| `netflix` | `#0a0a0a` | `#141414` | `#1d1d1d` | `#282828` | `#f5f5f5` | `#a3a3a3` | `#ff4d57` | `#fe666f` | `#140000` |
| `prime` | `#0f171e` | `#1a242f` | `#232c37` | `#2d3741` | `#f2f4f8` | `#9fb0be` | `#00a8e1` | `#24b3e4` | `#041620` |
| `disney` | `#040714` | `#12182b` | `#1b2133` | `#262c3e` | `#f1f4ff` | `#9da8c7` | `#02d6e8` | `#26dbeb` | `#04101c` |
| `max` | `#060710` | `#121426` | `#1b1d2f` | `#262839` | `#eef1fb` | `#9aa4c2` | `#71b8f2` | `#84c1f3` | `#06111e` |
| `apple` | `#121212` | `#232323` | `#2b2b2b` | `#363636` | `#f5f5f7` | `#a1a1a6` | `#f5f5f7` | `#f5f5f7` | `#121212` |
| `hulu` | `#040405` | `#121214` | `#1b1b1d` | `#262628` | `#f2f4f3` | `#9aa3a0` | `#1ce783` | `#3ce994` | `#04160c` |
| `crunchyroll` | `#111114` | `#1d1d22` | `#26262b` | `#303035` | `#f5f5f7` | `#a3a3ab` | `#ff6a14` | `#fe7f36` | `#140800` |
| `paramount` | `#001a36` | `#0e2847` | `#17304e` | `#223a57` | `#f0f5fc` | `#9cb2cc` | `#4f96ff` | `#67a4ff` | `#041022` |
| `plex` | `#0b0b0e` | `#16161a` | `#1f1f23` | `#2a2a2e` | `#f4f4f5` | `#a1a1aa` | `#f7c600` | `#f7cd25` | `#141000` |

**Light palettes**

| ID | bg | surface | surface2 | surface3 | fg | muted | accent | accentStrong | onAccent |
|---|---|---|---|---|---|---|---|---|---|
| `default` | `#f6f7fb` | `#ffffff` | `#eef1f7` | `#e2e7f1` | `#121622` | `#5d6678` | `#2f5fe0` | `#1f4bd0` | `#ffffff` |
| `netflix` | `#fafafa` | `#ffffff` | `#f1f1f1` | `#e5e5e5` | `#141414` | `#595959` | `#c40812` | `#aa0a12` | `#ffffff` |
| `prime` | `#f4f8fb` | `#ffffff` | `#f1f1f2` | `#e5e5e6` | `#0f171e` | `#4c5f6e` | `#006f99` | `#026287` | `#ffffff` |
| `disney` | `#f3f6fc` | `#ffffff` | `#f0f1f2` | `#e4e5e7` | `#0a1024` | `#4e5975` | `#006c85` | `#025e76` | `#ffffff` |
| `max` | `#f4f6fc` | `#ffffff` | `#f0f1f2` | `#e4e4e6` | `#0b0e1e` | `#4f5973` | `#1f5aa6` | `#1c4f92` | `#ffffff` |
| `apple` | `#f5f5f7` | `#ffffff` | `#f1f1f2` | `#e6e6e6` | `#1d1d1f` | `#5c5c63` | `#1d1d1f` | `#1d1d1f` | `#ffffff` |
| `hulu` | `#f3faf6` | `#ffffff` | `#f0f1f1` | `#e4e5e5` | `#0b1410` | `#4a5e54` | `#087f47` | `#086f3f` | `#ffffff` |
| `crunchyroll` | `#fcf7f4` | `#ffffff` | `#f1f1f1` | `#e6e5e5` | `#1a1412` | `#635147` | `#bd4100` | `#a53a03` | `#ffffff` |
| `paramount` | `#f2f6fc` | `#ffffff` | `#f0f1f3` | `#e3e6e9` | `#001a36` | `#465a73` | `#0052cc` | `#004ab6` | `#ffffff` |
| `plex` | `#fbfaf4` | `#ffffff` | `#f1f1f1` | `#e5e5e5` | `#171510` | `#5e5847` | `#8a6800` | `#795c02` | `#ffffff` |

**Names, inspiration, radii**

| ID | Name | Inspiration caption | `radius` | `radiusSm` |
|---|---|---|---|---|
| `default` | Pandora Default | Inspired by Pandora | `14px` | `10px` |
| `netflix` | Crimson Cinema | Inspired by Netflix | `8px` | `6px` |
| `prime` | Slate Prime | Inspired by Prime Video | `12px` | `8px` |
| `disney` | Aurora Navy | Inspired by Disney+ | `14px` | `10px` |
| `max` | Royal Velvet | Inspired by Max | `12px` | `8px` |
| `apple` | Cupertino Minimal | Inspired by Apple TV+ | `16px` | `12px` |
| `hulu` | Electric Mint | Inspired by Hulu | `12px` | `8px` |
| `crunchyroll` | Amber Anime | Inspired by Crunchyroll | `10px` | `8px` |
| `paramount` | Peak Cobalt | Inspired by Paramount+ | `14px` | `10px` |
| `plex` | Studio Gold | Inspired by Plex | `12px` | `8px` |

**Translucent / shadow tokens** (derived from `rgb(bg)`, `rgb(fg)` with lowercase hex → `r,g,b`):

| Token | Dark polarity | Light polarity |
|---|---|---|
| `headerBg` | `rgba(bgR,bgG,bgB,0.82)` | `rgba(bgR,bgG,bgB,0.84)` |
| `barBg` | `rgba(bgR,bgG,bgB,0.86)` | `rgba(bgR,bgG,bgB,0.88)` |
| `border` | `rgba(255,255,255,0.12)` | `rgba(fgR,fgG,fgB,0.12)` |
| `borderStrong` | `rgba(255,255,255,0.20)` | `rgba(fgR,fgG,fgB,0.22)` |
| `backdrop` | `rgba(0,0,0,0.58)` | `rgba(fgR,fgG,fgB,0.42)` |
| `shadow` | `0 12px 40px rgba(0,0,0,0.45)` | `0 12px 40px rgba(fgR,fgG,fgB,0.18)` |

These formulas reproduce the existing `public/css/app.css` default tokens exactly.

**Verified minimum WCAG contrast** across the 11 pairs `fg/bg`, `fg/surface`, `fg/surface2`, `fg/surface3`, `muted/bg`, `muted/surface`, `muted/surface2`, `accent/bg`, `accent/surface`, `onAccent/accent`, `onAccent/accentStrong` in both polarities:

| ID | Min CR |
|---|---|
| `default` | 5.10 |
| `netflix` | 5.66 |
| `prime` | 5.27 |
| `disney` | 5.57 |
| `max` | 6.17 |
| `apple` | 5.50 |
| `hulu` | 4.79 |
| `crunchyroll` | 5.04 |
| `paramount` | 5.05 |
| `plex` | 4.95 |

*(Design references extracted via web research on official brand palettes and dark-UI design systems; the Netflix dark palette uses a lighter accessible red `#ff4d57` with dark `onAccent #140000` so the accent also passes AA as link/tab text.)*

### `localStorage` Keys

- `pandora-theme-mode`: `"dark" | "light" | "system"` (fallback read from legacy `pandora-theme`)
- `pandora-theme-preset`: `"default" | "netflix" | "prime" | "disney" | "max" | "apple" | "hulu" | "crunchyroll" | "paramount" | "plex"`

## Error Handling

- **Unavailable `localStorage` (private mode / quota errors)**: All reads and writes are wrapped in `try/catch`. `saveThemePrefs` returns the resolved prefs so the caller applies the switch immediately for the current view; a reload or a system-theme event (which re-reads storage) falls back cleanly to `default` dark mode.
- **Corrupt or removed preset/mode values**: `resolveThemeMode` falls back to `"dark"`; `resolveThemePreset` falls back to `"default"`.
- **Missing `matchMedia`**: Treated safely as `prefersLight = false`; `watchSystemTheme` returns a no-op unsubscribe function.
- **Legacy Safari `matchMedia`**: `watchSystemTheme` uses `addEventListener("change")` when available, else `addListener`, and unsubscribes with the matching method.
- **Missing `meta[name="theme-color"]`**: Skipped silently without throwing.
- **Server-state isolation**: Appearance changes never call `/api/settings` and cannot fail due to offline/unconfigured backend states.

## Accepted Limitations (out of scope)

- `public/manifest.webmanifest` keeps `theme_color`/`background_color: "#0b0d12"` for install/splash; only the live `<meta name="theme-color">` is updated by theme selection.
- `public/offline.html` remains a standalone dark fallback page (not linked to `themes.css` or prefs); the cached app shell serves the themed app when offline.
- No third-party logos or trademarked brand assets; inspiration is text-only.

## Testing Strategy

All tests use `bun test` with `fast-check` property-based tests (zero live credentials; DOM-dependent helpers are tested through injectable `{ doc, win, storage }` fakes). New properties start at **`CP67`** (continuing after `CP66` in `.kiro/specs/cast-support/design.md`).

| CP | Property | Shape | Requirements | Test File |
|---|---|---|---|---|
| CP67 | `THEME_PRESETS` contains all 10 unique OTT preset IDs with complete `dark` and `light` palettes, valid `#rrggbb` hex values for the 9 opaque tokens, non-empty translucent/shadow strings, `radius`/`radiusSm`, and `inspiration` | Invariant | 1.1, 1.2, 1.5 | `tests/property/theme-manager.test.ts` |
| CP68 | Every preset's `dark` and `light` palette achieves WCAG AA contrast `>= 4.5:1` for `fg/bg`, `fg/surface`, `fg/surface2`, `fg/surface3`, `muted/bg`, `muted/surface`, `muted/surface2`, `accent/bg`, `accent/surface`, `onAccent/accent`, and `onAccent/accentStrong`; `contrastRatio` matches known WCAG reference values | Invariant | 1.3 | `tests/property/theme-manager.test.ts` |
| CP69 | `resolveThemeMode`, `resolveThemePreset`, `resolveEffectiveTheme`, `readStoredThemePrefs`, `saveThemePrefs`, `applyThemePrefs`, and `watchSystemTheme` handle legacy `pandora-theme` migration, arbitrary unknown values, system polarity, throwing storage, missing meta/matchMedia, `addListener` fallback, effective-polarity `dataset.theme`, `dataset.themePreset` and meta `theme-color` updates, system-only live re-apply, and unsubscribe | Round-trip + invariant + fake DOM | 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.4 | `tests/property/theme-manager.test.ts` |
| CP70 | `public/css/themes.css` defines `html.dark[data-theme-preset="<id>"]` and `html.light[data-theme-preset="<id>"]` for every preset and every `--app-*` token value in those blocks equals the corresponding `THEME_PRESETS` palette/radius literal; `public/index.html` links `/css/themes.css` after `/css/app.css`; its inline `THEME_COLORS` map matches `THEME_PRESETS` `dark.bg` / `light.bg` exactly; executing the inline pre-paint script against fake doc/storage sets classes, `dataset.theme`, `dataset.themePreset`, and `theme-color`, and falls back to default dark when storage throws | Parity + script-execution invariant | 1.4, 3.1, 3.2, 3.3, 3.4 | `tests/property/theme-manager.test.ts` |
| CP71 | Appearance is absent from `SETTINGS_FIELDS`, `buildSettingsPayload` ignores theme keys/patches, `isSettingsDirty` is unchanged by theme mode/preset changes, and the Settings Appearance code path emits zero `/api/settings` payloads | Isolation invariant | 4.5 | `tests/property/theme-manager.test.ts` |
| CP72 | `public/sw.js` `APP_SHELL` includes `/js/themes.js` and `/css/themes.css` (plus every `public/js/**/*.js` module), `VERSION >= pandora-v16`, and the five-tab bar remains unchanged | Invariant | 5.1, 5.3 | `tests/property/pwa.test.ts` |
| CP73 | `shouldShowThemeReset` is true exactly when `mode !== "dark" \|\| preset !== "default"`; `nextPresetIndex` wraps Left/Right by 1 and Up/Down by `columns` (default 2) modulo `total`, handles Home/End and unknown keys; reset prefs return `{ mode: "dark", preset: "default" }`; every preset's gallery card carries name, `"Inspired by …"` caption, and preview colors | Invariant | 4.1, 4.2, 4.3, 4.4, 4.6 | `tests/property/theme-manager.test.ts` |

### TDD & Verification Approach

1. Write red property tests for `CP67`–`CP73` before editing production files; confirm failure is for missing behavior.
2. Implement `public/js/themes.js`, `public/css/themes.css`, `public/index.html`, `public/js/app.js`, `public/js/pages/settings.js`, and `public/sw.js` cleanly; keep `default` tokens identical to the current base tokens.
3. Run `bun test`, `bun run typecheck`, `bun build --no-bundle` syntax checks for every `public/js/**/*.js`, and `bun run build`.
4. Verify in real Chrome (`ego-browser`) at `360×800`, `390×844`, `430×932`, `768×1024`, and `1280×800`: test mode toggle, preset switching across OTT themes (including light modes and keyboard navigation), computed `--app-bg`/`--app-accent`, `<meta name="theme-color">`, reload persistence, reset button, zero console errors, and zero horizontal overflow.
5. Update docs in the same change: `README.md` (Settings bullet), `docs/PLAN.md` (Settings description, manifest note that theme_color stays `#0b0d12`, repository layout), and `AGENTS.md` (layout list, test files).
