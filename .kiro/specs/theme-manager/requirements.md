# Requirements Document

## Introduction

This spec defines a **Theme Manager** for **Pandora HomeDroid** that upgrades the existing basic `Dark / Light / System` toggle in `/settings` into a full appearance system featuring **10 curated themes inspired by major OTT streaming platforms** (Pandora Default, Netflix, Prime Video, Disney+, Max, Apple TV+, Hulu, Crunchyroll, Paramount+, and Plex).

Every preset ships **both** a signature dark palette and a harmonized light palette, all verified to meet **WCAG AA contrast (`>= 4.5:1`)** for body text, muted labels, and button text on accent colors. Theme changes apply instantaneously on the client with zero flash on reload (via an inline pre-paint script in `public/index.html`), update `<meta name="theme-color">`, react live to OS color-scheme changes when mode is `System`, persist locally on the device (`localStorage`) without modifying server credentials, and require zero new runtime dependencies.

## Requirements

### Requirement 1: Curated OTT Theme Registry & Palette Tokens

**User Story:** As a Pandora user, I want to choose from predefined themes inspired by major OTT streaming platforms, so that Pandora looks and feels like my favorite cinema or streaming app.

#### Acceptance Criteria

1.1 WHEN `public/js/themes.js` defines `THEME_PRESETS` THEN it SHALL include 10 distinct presets with unique IDs: `default` (Pandora Default), `netflix` (Crimson Cinema), `prime` (Slate Prime), `disney` (Aurora Navy), `max` (Royal Velvet), `apple` (Cupertino Minimal), `hulu` (Electric Mint), `crunchyroll` (Amber Anime), `paramount` (Peak Cobalt), and `plex` (Studio Gold).
1.2 WHEN any preset is inspected THEN it SHALL declare `id`, `name`, `inspiration`, `radius`, `radiusSm`, and both `dark` and `light` palettes, each defining valid 6-digit `#rrggbb` hex values for `bg`, `surface`, `surface2`, `surface3`, `fg`, `muted`, `accent`, `accentStrong`, `onAccent`, plus translucent `headerBg`, `barBg`, `border`, `borderStrong`, `backdrop`, and `shadow` CSS token strings.
1.3 WHEN any preset's `dark` or `light` palette is evaluated for luminance contrast THEN `fg` on `bg`, `fg` on `surface`, `fg` on `surface2`, `fg` on `surface3`, `muted` on `bg`, `muted` on `surface`, `muted` on `surface2`, `accent` on `bg`, `accent` on `surface`, `onAccent` on `accent`, and `onAccent` on `accentStrong` SHALL each achieve a WCAG AA contrast ratio of at least `4.5:1`.
1.4 WHEN the CSS overrides live in `public/css/themes.css` THEN every preset SHALL map to `html.dark[data-theme-preset="<id>"]` and `html.light[data-theme-preset="<id>"]` rules setting the existing `--app-*` custom properties (including `--app-radius` and `--app-radius-sm`) so every existing page and component re-skins automatically without per-page edits.
1.5 WHEN a theme description references a real streaming platform THEN it SHALL present the theme as *"Inspired by …"* (original aesthetic interpretation) without embedding third-party logos or trademarked brand assets.

### Requirement 2: Appearance Mode Resolution & Legacy Migration

**User Story:** As a Pandora user, I want my Dark / Light / System mode toggle to work seamlessly with any selected OTT theme and preserve my previous theme choice after upgrading.

#### Acceptance Criteria

2.1 WHEN the app resolves the active appearance mode THEN `resolveThemeMode` SHALL accept `"dark"`, `"light"`, or `"system"`, defaulting to `"dark"` on missing or unknown values.
2.2 WHEN the app migrates from legacy storage (`localStorage["pandora-theme"]`) and `localStorage["pandora-theme-mode"]` is absent THEN `readStoredThemePrefs` SHALL honor the legacy `"dark"`, `"light"`, or `"system"` value and write the migrated key only on explicit save/change without crashing if storage is unavailable.
2.3 WHEN `resolveThemePreset` receives an unknown, empty, or malformed preset ID THEN it SHALL fall back safely to `"default"`.
2.4 WHEN `resolveEffectiveTheme({ mode, preset, prefersLight })` runs THEN `"system"` SHALL resolve polarity to `"light"` when `prefersLight` is true and `"dark"` otherwise, while preserving the selected `preset` ID so every OTT theme works legibly in both dark and light modes.
2.5 WHEN mode is `"system"` and the OS color scheme changes while Pandora is open THEN a `matchMedia("(prefers-color-scheme: light)")` change listener (using `addEventListener("change")` with an `addListener` fallback when unavailable) SHALL re-apply the effective theme and `<meta name="theme-color">` immediately without reloading the page.

### Requirement 3: Zero-Flash Pre-Paint & Browser Chrome Sync

**User Story:** As a Pandora user, I want my selected OTT theme and mode applied before the first paint with a matching browser/PWA status bar color, so there is never a jarring flash on load.

#### Acceptance Criteria

3.1 WHEN `public/index.html` loads THEN its inline pre-paint `<script>` SHALL read `pandora-theme-mode` (falling back to `pandora-theme`) and `pandora-theme-preset`, resolve polarity against `matchMedia("(prefers-color-scheme: light)")`, and set `html.dark` / `html.light`, `html.dataset.theme` (effective polarity `"dark"` or `"light"`, never `"system"`), and `html.dataset.themePreset` synchronously before stylesheet paint.
3.2 WHEN `applyThemePrefs` or the inline pre-paint script applies a resolved theme THEN `<meta name="theme-color">` SHALL be updated to the resolved palette's exact `bg` hex value.
3.3 WHEN automated tests compare `public/index.html`'s inline `theme-color` lookup map against `THEME_PRESETS` in `public/js/themes.js` THEN every preset ID and both its `dark.bg` and `light.bg` values SHALL match identically with zero drift.
3.4 WHEN `localStorage` throws (private browsing or restricted context) THEN both the inline pre-paint script and `public/js/themes.js` SHALL swallow the error and fall back cleanly to `default` dark mode.

### Requirement 4: Settings Screen Theme Toggle & Preset Gallery

**User Story:** As a Pandora user, I want to toggle Dark / Light / System mode and browse visual preview cards for every OTT theme right inside Settings, so I can preview and switch themes effortlessly on my phone.

#### Acceptance Criteria

4.1 WHEN the user opens `/settings` THEN the **Appearance** card SHALL display the `Dark` / `Light` / `System` segmented mode toggle (`>= 44×44 px` touch targets) above a visual preset gallery.
4.2 WHEN the preset gallery renders THEN it SHALL use an accessible radio group (`role="radiogroup"`, `aria-label="Theme preset"`) where each preset card (`role="radio"`, `aria-checked`, `>= 44×44 px`) displays a mini swatch preview (background, surface, accent pill, radius sample), the preset name, the `"Inspired by …"` caption, and an active check indicator.
4.3 WHEN the preset gallery renders at mobile widths (`< 600 px`, including `360–430 px`) THEN it SHALL use a 2-column grid with zero horizontal overflow; at `>= 600 px` it SHALL use 3 columns, and at `>= 1024 px` it SHALL expand to 5 columns.
4.4 WHEN the user navigates the preset gallery using Arrow keys, Home, or End THEN roving tabindex SHALL move focus and selection-follows-focus SHALL select, apply, and persist the focused preset (Arrow Right/Left ±1, Arrow Up/Down ±column count with wrap, Home first, End last) with keyboard accessibility.
4.5 WHEN the user taps a mode toggle or preset card THEN the theme SHALL apply and persist in `localStorage` immediately with a single subtle haptic feedback (respecting `prefers-reduced-motion`; the mode segmented control relies on `createSegmented`'s built-in haptic), and the Settings credential Save bar dirty state (`isSettingsDirty`) SHALL remain unchanged (Appearance is device-local, never sent to `/api/settings`).
4.6 WHEN a non-default preset or non-dark mode is active THEN the Appearance card SHALL show a `"Reset to default"` action (`>= 44×44 px`), distinct from the credential Save bar's `Reset`, that restores mode `"dark"` and preset `"default"` immediately and persists them without affecting `isSettingsDirty`.

### Requirement 5: Reduced Motion, PWA Precache & Verification

**User Story:** As a Pandora maintainer deploying to Homedroid, I want the theme manager to stay zero-dependency, respect reduced motion, update the service worker precache, and pass full automated and real-browser verification.

#### Acceptance Criteria

5.1 WHEN `public/js/themes.js` and `public/css/themes.css` are added THEN `public/index.html` SHALL link `/css/themes.css` after `/css/app.css`, `public/sw.js` `APP_SHELL` SHALL include both `/js/themes.js` and `/css/themes.css`, and `VERSION` SHALL be bumped to `"pandora-v16"` (greater than `pandora-v15`).
5.2 WHEN `prefers-reduced-motion: reduce` is enabled THEN theme swatch press transitions and color transitions SHALL be disabled/instant.
5.3 WHEN layout changes are applied THEN the five-tab bottom navigation bar SHALL remain unchanged, all interactive controls SHALL meet `>= 44×44 px`, and all inputs SHALL remain `>= 16 px`.
5.4 WHEN `bun test`, `bun run typecheck`, `bun build --no-bundle` syntax checks across `public/js/**/*.js`, and `bun run build` run THEN all new correctness properties (`CP67`–`CP72`) and all existing tests SHALL pass with zero regressions.
5.5 WHEN `/settings` is checked in real Chrome (`ego-browser`) at `360×800`, `390×844`, `430×932`, `768×1024`, and `1280×800` THEN switching across modes and OTT presets (dark and light, plus keyboard navigation) SHALL update `--app-bg`, `--app-accent`, `data-theme-preset`, and `<meta name="theme-color">`, persist across reload without flash, show zero console errors, and produce zero horizontal overflow.
5.6 WHEN the theme manager ships THEN `README.md`, `docs/PLAN.md` (Settings description, manifest `theme_color` note, repository layout), and `AGENTS.md` (layout and test-file lists) SHALL describe the new theme files and behavior, and the spec SHALL record that `manifest.webmanifest` keeps `#0b0d12` and `public/offline.html` remains a standalone dark fallback.
