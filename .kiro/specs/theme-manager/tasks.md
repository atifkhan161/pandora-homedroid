# Implementation Plan

- [x] 1. Create theme registry, WCAG-verified OTT palettes, and mode/preset resolver (`CP67`, `CP68`, `CP69`)
  - [x] 1.1 Write red property tests in `tests/property/theme-manager.test.ts` for `CP67` (10 unique OTT preset IDs, complete 15-token shape, `#rrggbb` hex validation, `inspiration` naming, radii), `CP68` (`contrastRatio >= 4.5` across the 11 pairs `fg/bg`, `fg/surface`, `fg/surface2`, `fg/surface3`, `muted/bg`, `muted/surface`, `muted/surface2`, `accent/bg`, `accent/surface`, `onAccent/accent`, `onAccent/accentStrong` in both dark and light modes, plus known WCAG reference values), and `CP69` (`resolveThemeMode`, `resolveThemePreset`, `resolveEffectiveTheme`, legacy `pandora-theme` migration, throwing storage, `applyThemePrefs` DOM writes with `dataset.theme` as effective polarity and `theme-color`, and `watchSystemTheme` system-only live re-apply, `addListener` fallback, missing meta/matchMedia, and unsubscribe using fake `{ doc, win, storage }`).
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.4_
    - _Properties: CP67, CP68, CP69_
  - [x] 1.2 Implement `public/js/themes.js` exporting `THEME_MODE_KEY`, `LEGACY_THEME_KEY`, `THEME_PRESET_KEY`, `THEME_MODES`, `DEFAULT_THEME_MODE`, `DEFAULT_THEME_PRESET`, `THEME_PRESETS` (full literal tokens per Design tables; `default` matches existing `public/css/app.css` base tokens exactly), `contrastRatio`, `mixHex`, `resolveThemeMode`, `resolveThemePreset`, `getThemePreset`, `resolveEffectiveTheme`, `readStoredThemePrefs`, `saveThemePrefs`, `applyThemePrefs`, `watchSystemTheme`, `shouldShowThemeReset`, and `nextPresetIndex`.
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 3.2, 3.4_
    - _Properties: CP67, CP68, CP69_

- [x] 2. Add OTT preset stylesheet, pre-paint bootstrap, and live OS theme listener (`CP70`)
  - [x] 2.1 Write red parity tests in `tests/property/theme-manager.test.ts` for `CP70`: `public/css/themes.css` contains `html.dark[data-theme-preset="<id>"]` and `html.light[data-theme-preset="<id>"]` blocks for all 10 presets and every token literal (`--app-bg` through `--app-radius-sm`) matches the registry; `public/index.html` links `/css/themes.css` after `/css/app.css`; the inline `THEME_COLORS` map matches `THEME_PRESETS` `dark.bg` / `light.bg`; executing the extracted inline script against a fake doc/storage sets classes, `dataset.theme`, `dataset.themePreset`, and `theme-color`, and falls back to default dark when storage throws.
    - _Requirements: 1.4, 3.1, 3.2, 3.3, 3.4_
    - _Properties: CP70_
  - [x] 2.2 Create `public/css/themes.css` defining all 10 dual-polarity OTT preset token blocks (`--app-bg`, `--app-surface`, `--app-surface-2`, `--app-surface-3`, `--app-fg`, `--app-muted`, `--app-accent`, `--app-accent-strong`, `--app-on-accent`, `--app-header-bg`, `--app-bar-bg`, `--app-border`, `--app-border-strong`, `--app-backdrop`, `--app-shadow`, `--app-radius`, `--app-radius-sm`) from the Design token tables/formulas (keeping `default` identical to current base tokens), responsive `.theme-grid` / `.theme-card` / `.theme-actions` swatch styles (2 cols `< 600 px`, 3 cols at `>= 600 px`, 5 cols at `>= 1024 px`), `>= 44×44 px` touch targets, and `prefers-reduced-motion: reduce` overrides.
    - _Requirements: 1.4, 4.2, 4.3, 5.2, 5.3_
    - _Properties: CP70_
  - [x] 2.3 Update `public/index.html` to link `/css/themes.css` after `/css/app.css` and replace the inline pre-paint script with `THEME_COLORS` reading `pandora-theme-mode` (fallback `pandora-theme`) and `pandora-theme-preset` to set `html.dark`/`html.light`, `dataset.theme` (effective polarity), `dataset.themePreset`, and `<meta name="theme-color">` with `try/catch` fallback to default dark.
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
    - _Properties: CP70_
  - [x] 2.4 Wire `watchSystemTheme()` in `public/js/app.js` during `boot()` so OS color-scheme changes re-apply the effective theme live when mode is `"system"` (using `addEventListener("change")` with `addListener` fallback).
    - _Requirements: 2.5_
    - _Properties: CP69_

- [x] 3. Upgrade Settings Appearance card with mode toggle, OTT preset gallery, and reset (`CP71`, `CP73`)
  - [x] 3.1 Write red tests in `tests/property/theme-manager.test.ts` for `CP71` (Appearance absent from `SETTINGS_FIELDS`, `buildSettingsPayload` ignores theme keys, `isSettingsDirty` unchanged, Settings Appearance code path emits zero `/api/settings` payloads) and `CP73` (`shouldShowThemeReset`, `nextPresetIndex` wrap/columns/Home/End/unknown keys, reset prefs `{ mode: "dark", preset: "default" }`, gallery card metadata from registry).
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_
    - _Properties: CP71, CP73_
  - [x] 3.2 Update `public/js/pages/settings.js` to replace inline theme helpers with `public/js/themes.js` and render the `Dark / Light / System` segmented control (no extra haptic — `createSegmented` already fires `haptic(6)`), accessible preset swatch radio group (`role="radiogroup"`, roving tabindex, Arrow/Home/End keyboard navigation via `nextPresetIndex` with selection-follows-focus, mini swatch preview, name, `"Inspired by …"` caption, active check badge, one `haptic(6)` per change), and conditional `"Reset to default"` button distinct from the credential Save-bar Reset.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 5.2, 5.3_
    - _Properties: CP69, CP71, CP73_

- [x] 4. Bump service worker precache, update docs, and run full verification (`CP72`)
  - [x] 4.1 Write red test for `CP72` in `tests/property/pwa.test.ts`: `public/sw.js` `APP_SHELL` includes `/js/themes.js` and `/css/themes.css` (and every `public/js/**/*.js` module), `VERSION >= pandora-v16`, and five-tab navigation remains unchanged.
    - _Requirements: 5.1, 5.3_
    - _Properties: CP72_
  - [x] 4.2 Add `"/css/themes.css"` and `"/js/themes.js"` to `APP_SHELL` and bump `VERSION` to `"pandora-v16"` in `public/sw.js`.
    - _Requirements: 5.1_
    - _Properties: CP72_
  - [x] 4.3 Update docs in the same change: `README.md` Settings bullet, `docs/PLAN.md` Settings description, manifest note (theme_color stays `#0b0d12`), and repository layout, and `AGENTS.md` layout/test-file list.
    - _Requirements: 5.6_
    - _Properties: CP67, CP72_
  - [x] 4.4 Run `bun test`, `bun run typecheck`, `bun build --no-bundle` syntax checks across every `public/js/**/*.js`, and `bun run build`; verify `/settings` in real Chrome (`ego-browser`) at `360×800`, `390×844`, `430×932`, `768×1024`, and `1280×800` (mode toggle, OTT presets in dark and light, keyboard navigation, `--app-bg`/`--app-accent`, `<meta name="theme-color">`, reload persistence, reset action, zero console errors, zero horizontal overflow).
    - _Requirements: 5.4, 5.5_
    - _Properties: CP67, CP68, CP69, CP70, CP71, CP72, CP73_
