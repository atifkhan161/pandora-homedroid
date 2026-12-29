# Implementation Plan

- [x] 1. Build pure native-UX helpers and red property tests (`CP34`–`CP42`)
  - [x] 1.1 Write red property tests in `tests/property/native-ux.test.ts` for `CP34`–`CP42` covering navigation direction classification, active-tab re-tap planning, bounded LRU browse cache, Search URL round-trip, bottom-sheet drag physics, torrent key reconciliation, Settings dirty-state oracle, install-banner TTL gate, and toast queue cap. Extend `tests/property/pwa.test.ts` to assert `/js/ux.js` is precached and `VERSION > 10`. Confirm all new tests fail before implementation.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 3.2, 3.3, 4.1, 5.3, 5.4, 6.1, 6.2, 6.4, 7.1, 7.2_
    - _Properties: CP34, CP35, CP36, CP37, CP38, CP39, CP40, CP41, CP42_
  - [x] 1.2 Implement `public/js/ux.js` with pure, DOM-free exports: `classifyNavDirection`, `planTabTap`, `createBoundedCache`, `parseSearchParams`, `serializeSearchParams`, `resolveSheetDrag`, `reconcileTorrentKeys`, `isSettingsDirty`, `shouldShowInstallBanner`, and `enqueueToastState`.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 3.2, 3.3, 4.1, 5.3, 5.4, 6.1, 6.2, 6.4, 7.5_
    - _Properties: CP34, CP35, CP36, CP37, CP38, CP39, CP40, CP41, CP42_
  - [x] 1.3 Run `bun test` and confirm `CP34`–`CP41` and the `enqueueToastState` part of `CP42` pass (leaving only the `sw.js` precache/version check pending until task 6).
    - _Requirements: 8.1_
    - _Properties: CP34, CP35, CP36, CP37, CP38, CP39, CP40, CP41_

- [x] 2. Make movie and TV detail pages immersive with a single back control
  - [x] 2.1 Add `setHeaderHidden(hidden)` and `setDetailRoute(isDetail)` to `public/js/components/app-shell.js` and wire them from `public/js/app.js` when `match.page` is `movie-detail` or `tv-detail` so the global `"Movie"`/`"TV Show"` header is hidden on detail screens and `.is-detail` is toggled on `#app-shell`.
    - _Requirements: 1.1, 1.5, 6.3_
  - [x] 2.2 Update `public/js/pages/detail-page.js` and `public/css/app.css` so the full-bleed hero extends into `env(safe-area-inset-top)` with a single floating circular blurred back button, and add a compact blurred sticky top bar (back button, truncated title, bookmark toggle) that cross-fades in only after scrolling past the hero threshold so exactly one back control is visible at any scroll position.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 7.3_
  - [x] 2.3 Export `prefetchDetail(mediaType, id)` from `public/js/pages/detail-page.js` (ignoring failures silently) and call it on `pointerdown` in `public/js/components/poster-card.js`.
    - _Requirements: 2.6_

- [x] 3. Upgrade navigation transitions, tab re-tap, browse cache, and Search URL sync
  - [x] 3.1 Integrate `classifyNavDirection` in `public/js/router.js` and add `fade` cross-fade keyframes in `public/js/components/transitions.js` and `public/css/app.css` (gated on `prefers-reduced-motion: reduce`) so peer tabs and filter chips fade while list→detail pushes and history back pops.
    - _Requirements: 2.1, 2.2, 7.4_
    - _Properties: CP34_
  - [x] 3.2 Wire `planTabTap` in `public/js/components/tab-bar.js` / `public/js/app.js` so tapping the active tab smoothly scrolls to top when `scrollY > 0`, navigates to the tab root from a nested filter/detail route, and no-ops at the top of the root. Keep the five-tab bar unchanged.
    - _Requirements: 2.3, 2.4, 7.2_
    - _Properties: CP35_
  - [x] 3.3 Share a module-level `createBoundedCache(12)` across mounts in `public/js/pages/browse.js` so Back from detail restores loaded items and scroll position immediately without flashing skeletons, and assign `view-transition-name` only to the active navigated poster card in `public/js/components/poster-card.js` / `public/js/pages/detail-page.js`.
    - _Requirements: 2.5, 2.9_
    - _Properties: CP36_
  - [x] 3.4 Sync Search query and type in `public/js/pages/search.js` using `parseSearchParams` / `serializeSearchParams` via `history.replaceState`, and add an accessible 44×44 px inline clear button (`×`) that clears the query, resets URL params, returns to recent searches, and refocuses the input.
    - _Requirements: 2.7, 2.8, 7.3, 7.5_
    - _Properties: CP37_

- [x] 4. Refine bottom-sheet physics and live Torrents reconciliation
  - [x] 4.1 Update `public/js/components/bottom-sheet.js` and `public/css/app.css` to support dragging from the handle, header bar, and body top (`scrollTop <= 0`), velocity flick-to-dismiss and rubber-band damping via `resolveSheetDrag`, proportional backdrop opacity fade, slide-down exit animation before `dialog.close()` (instant under reduced motion), and calm initial focus (no auto-focus ring on the `×` close button when opened via pointer/touch).
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 7.3, 7.4_
    - _Properties: CP38_
  - [x] 4.2 Update `public/js/pages/torrents.js` to reconcile torrent cards in-place by `hash` via `reconcileTorrentKeys` on every 3 s poll, keep previously loaded rows visible with a non-destructive `.torrents-stale-banner` + Retry on background poll errors, hide the transfer polling bar on the Plugins tab, and emit haptic feedback on Torrents/Plugins tab switches.
    - _Requirements: 4.1, 4.2, 4.3, 7.4_
    - _Properties: CP39_
  - [x] 4.3 Replace raw OS emoji indicators (`🟢`/`🔴`) in `public/js/pages/torrents.js` and `public/js/components/torrent-sheet.js` with crisp semantic dot/icon indicators and apply `font-variant-numeric: tabular-nums` to ratings, speeds, progress percentages, ETAs, sizes, and seed/peer counts in `public/css/app.css`.
    - _Requirements: 4.4, 4.5_

- [x] 5. Add instant Watchlist Undo and dirty-aware Settings controls
  - [x] 5.1 Update `public/js/pages/watchlist.js` to remove tiles optimistically while guarding duplicate in-flight requests per key, show a toast with an **Undo** action that restores the exact snapshot via `PUT /api/watchlist/:mediaType/:id`, and roll the tile back to its original position with an error toast if `DELETE` fails.
    - _Requirements: 5.1, 5.2, 7.3_
  - [x] 5.2 Update `public/js/pages/settings.js`, `public/js/icons.js`, and `public/css/app.css` to drive the floating Save/Reset bar from `isSettingsDirty` so it stays tucked/non-obscuring when clean and reveals when changes exist, and add an accessible 44×44 px eye/eye-off visibility toggle for typed secret inputs (`tmdbCredential`, `qbtApiKey`, `qbtPassword`) that never exposes stored server secrets.
    - _Requirements: 5.3, 5.4, 5.5, 7.3, 7.5_
    - _Properties: CP40_

- [x] 6. Polish shell chrome, install banner TTL, toasts, touch rules, and SW precache
  - [x] 6.1 Update `public/js/components/app-shell.js` and `public/css/app.css` to make the install banner compact/single-line, hide it on detail routes and in standalone mode, and persist dismissal timestamp in `localStorage` (`pandora-install-dismissed-at`) evaluated via `shouldShowInstallBanner`.
    - _Requirements: 6.1, 6.2_
    - _Properties: CP41_
  - [x] 6.2 Update `public/js/components/toast.js` and `public/css/app.css` to cap visible toasts at 2 via `enqueueToastState`, add pointer swipe-down dismissal (instant under reduced motion), and offset `.toast-container` above the detail sticky CTA via `--toast-bottom-offset`.
    - _Requirements: 6.3, 6.4, 7.4_
    - _Properties: CP42_
  - [x] 6.3 Add `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none` on interactive chrome (`.app-header`, `.tab-bar`, `.btn`, `.icon-button`, `.chip`, `.segmented__item`, `.bottom-sheet__handle`), tighten standalone contrast and safe-area padding for both dark and light themes, and ensure every new animation/transition is neutralized under `@media (prefers-reduced-motion: reduce)`.
    - _Requirements: 6.5, 6.6, 7.4_
  - [x] 6.4 Update `public/sw.js` to add `/js/ux.js` to `APP_SHELL` and bump `VERSION` beyond `pandora-v10` (e.g., `pandora-v11`).
    - _Requirements: 7.1_
    - _Properties: CP42_

- [x] 7. Verify all checks, real-browser UX, and sync project documentation
  - [x] 7.1 Add focused regression example tests in `tests/property/native-ux.test.ts` (detail header hide, Search clear URL reset, stale torrent poll retention, Watchlist Undo restore, short fast-flick sheet dismiss) and run `bun test`, `bun run typecheck`, JS syntax checks for every `public/js/**/*.js`, and `bun run build`.
    - _Requirements: 8.1, 8.2_
    - _Properties: CP34, CP35, CP36, CP37, CP38, CP39, CP40, CP41, CP42_
  - [x] 7.2 Verify in real Chrome via Interceptor against local stubs at 390×844, 360×800, 430×932, 768, and 1280 px: immersive detail header and single back control, fade vs push/pop transitions, active-tab re-tap, browse cache/scroll restore, Search URL sync and clear button, sheet drag/flick/exit/calm-focus, torrent reconciliation/stale error banner/dot icons/tabular numerals, Watchlist Undo, Settings dirty bar and password toggle, install banner TTL/detail hiding, toast cap/offset, 44×44 targets, ≥ 16 px inputs, five-tab bar unchanged, reduced motion, standalone contrast, and zero console errors; capture updated screenshots.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3, 5.4, 5.5, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 7.4, 7.5, 8.3_
  - [x] 7.3 Update `README.md`, `AGENTS.md`, and `docs/PLAN.md` to document `public/js/ux.js`, the native UX optimizations, and the bumped service-worker cache version, then mark completed tasks `[x]` only after all checks pass.
    - _Requirements: 8.4_
