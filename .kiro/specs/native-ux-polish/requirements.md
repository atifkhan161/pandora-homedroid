# Requirements Document

## Introduction

Pandora HomeDroid already implements a mobile-first PWA shell, bottom tab bar, large-title collapsing header, bottom sheets, View Transitions, Watchlist, Torrents polling, and Settings. An audit of the current frontend code (`public/js/`, `public/css/app.css`, `public/sw.js`) and captured mobile/desktop screenshots (`docs/screenshots/`) identified concrete rough edges that still feel "web-like" rather than native:

- Detail pages render **two** back buttons and a large `"Movie"` / `"TV Show"` header above the full-bleed hero backdrop.
- Peer tab switches and filter-chip taps play a horizontal `"push"` slide animation instead of a subtle fade, active tabs do not scroll-to-top/pop-to-root on re-tap, browse lists recreate their cache on every mount (breaking instant Back navigation and scroll restoration), and Search drops its query on Back.
- Bottom sheets only drag from the 28 px handle, snap shut without a closing animation or velocity flick, and show a harsh focus ring on the `×` close button when opened via `<dialog>.showModal()`.
- The Torrents page replaces every card DOM node on each 3 s poll (preventing smooth progress-bar animation and wiping valid data on transient errors), shows polling controls on the Plugins tab, and uses raw OS emojis (`🟢`/`🔴`) instead of crisp dot/icon indicators with tabular numerals.
- Removing a saved title from `/watchlist` blocks on the network with no Undo action; Settings keeps the floating Save/Reset bar visible even when clean (covering card content) and offers no visibility toggle for typed secret inputs.
- The install banner wraps awkwardly on 390 px phones, appears on detail screens, and re-prompts every session; toasts do not clear the detail sticky CTA or cap stacking; interactive chrome allows accidental long-press text selection.

This spec defines the requirements to resolve every issue above using the existing zero-dependency stack (vanilla ES modules, Basecoat CSS 1.5.2 tokens, TypeScript on Bun 1.3.0) with no new dependencies and no sixth tab.

## Requirements

### Requirement 1

**User Story:** As a Pandora user, I want movie and TV detail pages to feel truly immersive with a single clear back control, so that artwork fills the top of the screen like a native media app.

#### Acceptance Criteria

1. WHEN a user opens `/movie/:id` or `/tv/:id` THEN the system SHALL hide the global app header bar at the top of the screen so the hero backdrop bleeds up to the top safe-area inset.
2. WHEN a detail page is rendered THEN the system SHALL display exactly one visible back control at any scroll position (the floating circular blurred back button over the hero while at the top, and the compact bar's back button once scrolled past the hero threshold).
3. WHEN a user scrolls past the detail hero threshold THEN the system SHALL reveal a compact blurred sticky top bar displaying the actual title name, back button, and bookmark toggle action.
4. WHEN a detail page is scrolled back above the hero threshold THEN the compact sticky top bar SHALL hide cleanly without shifting page layout.
5. WHEN a detail page displays metadata, hero artwork, or cast THEN the system SHALL reserve the top safe-area inset (`env(safe-area-inset-top)`) for the floating back control and compact bar.

### Requirement 2

**User Story:** As a Pandora user, I want navigation between tabs, filters, search, and detail pages to match native iOS/Android motion and preserve my place, so that browsing feels instant and predictable.

#### Acceptance Criteria

1. WHEN the router navigates between peer tabs (`movies`, `tv`, `search`, `torrents`, `settings`) OR between filters within the same browse section (`/movies/:a` ↔ `/movies/:b`, `/tv/:a` ↔ `/tv/:b`) THEN the system SHALL use a subtle cross-fade or instant transition (`"fade"` or `"none"`) and SHALL NOT play a horizontal `"push"` or `"pop"` slide.
2. WHEN the router navigates from a list/search/watchlist screen into a detail screen (`/movie/:id`, `/tv/:id`) THEN the system SHALL use `"push"` direction, and WHEN navigating back via history pop THEN the system SHALL use `"pop"` direction.
3. WHEN a user taps the already-active tab in the bottom tab bar AND the page is scrolled (`scrollY > 0`) THEN the system SHALL smoothly scroll to the top instead of resetting the route.
4. WHEN a user taps the already-active tab AND the page is at the top of a nested filter or detail route within that tab THEN the system SHALL navigate to that tab's default root route; WHEN already at the top of the tab's root route THEN the tap SHALL be a no-op.
5. WHEN a user navigates away from a Movies or TV browse page and returns THEN the system SHALL reuse a bounded session-scoped in-memory list cache (LRU) so previously loaded pages render immediately without skeletons and scroll restoration lands at the prior scroll position.
6. WHEN a user presses down on a poster card (`pointerdown`) THEN the system SHALL opportunistically prefetch the corresponding TMDB detail endpoint (ignoring errors silently) so opening the detail view starts with warm data.
7. WHEN a user searches on `/search` THEN the system SHALL reflect the trimmed query and selected type (`movie` or `tv`) in the URL via `history.replaceState` so navigating to a detail page and back restores the search input, type, and results.
8. WHEN the search input is non-empty THEN the search bar SHALL display an accessible 44×44 px clear button that empties the query, clears URL query parameters, returns to recent searches, and refocuses the input.
9. WHEN navigating from a poster card to a detail page with View Transitions supported and allowed THEN the poster card's `view-transition-name` SHALL match the detail poster only on the active card/target so duplicate transition names never abort the transition.

### Requirement 3

**User Story:** As a Pandora user, I want bottom sheets to drag naturally from the top area, animate closed smoothly, and open without harsh focus outlines, so that sheets feel indistinguishable from native drawers.

#### Acceptance Criteria

1. WHEN a user drags downward from the sheet drag handle, the sheet header bar, OR the sheet body while scrolled to the top (`body.scrollTop <= 0`) THEN the bottom sheet SHALL track the finger vertically.
2. WHEN a user drags above the top snap point THEN the system SHALL apply damped rubber-band resistance; WHILE dragging downward THEN the system SHALL fade the backdrop opacity proportionally to drag progress.
3. WHEN a drag ends THEN the sheet SHALL dismiss if downward displacement exceeds the distance threshold OR downward velocity exceeds the flick threshold; otherwise it SHALL snap smoothly back to its current snap point.
4. WHEN a bottom sheet closes (via swipe, backdrop tap, Escape, or Close button) THEN the system SHALL run a brief slide-down exit transition before removing the `<dialog>` open state, except when `prefers-reduced-motion: reduce` is active where closing SHALL be immediate.
5. WHEN a bottom sheet opens THEN the system SHALL NOT place an initial `:focus-visible` outline on the circular `×` close button when opened via pointer/touch; keyboard focus SHALL remain inside the sheet and return to the trigger element on close.

### Requirement 4

**User Story:** As a Pandora user, I want the Torrents page and torrent search results to update smoothly without flickering, stay resilient on transient errors, and look crisp like a native app.

#### Acceptance Criteria

1. WHEN the Torrents page polls every 3 seconds THEN the system SHALL reconcile torrent cards in-place by `hash` (inserting new hashes, updating changed nodes/widths/text in place, removing vanished hashes) rather than replacing the whole list fragment so progress bars animate smoothly and focus/scroll remain intact.
2. IF a background poll fails after valid torrent data has already loaded THEN the system SHALL keep the existing torrent list and speeds visible and show a non-destructive inline retry banner instead of clearing the screen.
3. WHEN the Plugins tab is active on `/torrents` THEN the system SHALL hide the live transfer refresh/polling status bar (or reflect plugin status cleanly) and SHALL trigger light haptic feedback when switching between Torrents and Plugins tabs.
4. WHEN displaying torrent seeders and leechers in both the Torrents page and the Torrent search sheet THEN the system SHALL render crisp semantic dot/icon indicators instead of raw OS emoji characters (`🟢`, `🔴`).
5. WHEN displaying dynamic numeric metrics (ratings, torrent speeds, progress percentages, ETAs, sizes, seeders/leechers counts) THEN the system SHALL apply `font-variant-numeric: tabular-nums` so numbers do not horizontally jitter during updates.

### Requirement 5

**User Story:** As a Pandora user, I want watchlist removal to feel instant with an Undo safety net and Settings to stay uncluttered until I edit something, so that everyday actions feel fast and safe.

#### Acceptance Criteria

1. WHEN a user removes an item on `/watchlist` THEN the system SHALL remove the tile immediately (optimistically), guard against duplicate in-flight requests for the same key, and show a toast with an **Undo** action that re-saves the exact snapshot via `PUT /api/watchlist/:mediaType/:id` (reinserting it in newest-first order).
2. IF an optimistic removal on `/watchlist` fails THEN the system SHALL restore the removed tile to its prior position and show a readable error toast.
3. WHEN the Settings form has no typed non-whitespace values and no pending clear flags THEN the floating Save/Reset bar SHALL NOT obscure form cards (hidden or tucked cleanly with non-overlapping clean state).
4. WHEN any Settings field has non-whitespace input OR any saved field is marked for clearing THEN the floating Save/Reset bar SHALL appear with active Save and Reset actions.
5. WHEN a user types into a Settings secret-entry input (`tmdbCredential`, `qbtApiKey`, `qbtPassword`) THEN the field SHALL provide an accessible 44×44 px visibility toggle that reveals or masks only the currently typed text and NEVER exposes or fetches stored server secrets.

### Requirement 6

**User Story:** As a Pandora user, I want banners, toasts, and touch interactions across the shell to stay out of the way and behave like native OS chrome.

#### Acceptance Criteria

1. WHEN the PWA install banner is eligible THEN the system SHALL render it as a compact single-line bar with non-wrapping text, SHALL hide it on detail screens (`/movie/:id`, `/tv/:id`), and SHALL suppress it for a configurable cooldown TTL in `localStorage` once dismissed (never re-showing in the same session or within TTL).
2. WHEN the app renders in standalone display mode THEN the install banner SHALL never render.
3. WHEN a toast is shown on a screen with a sticky bottom CTA (detail pages) THEN `.toast-container` SHALL offset above the sticky CTA instead of assuming the tab bar height.
4. WHEN multiple toasts are triggered rapidly THEN the toast queue SHALL cap simultaneously visible toasts at 2 (dismissing the oldest first) and SHALL allow swipe-down dismissal on touch/pointer devices.
5. WHEN a user long-presses or drags across interactive chrome (`.app-header`, `.tab-bar`, `.btn`, `.icon-button`, `.chip`, `.segmented__item`, `.bottom-sheet__handle`) THEN accidental text selection and OS touch callouts SHALL be suppressed (`user-select: none; -webkit-user-select: none; -webkit-touch-callout: none`).
6. WHEN running in `display-mode: standalone` THEN header, tab bar, and sticky CTA surfaces SHALL maintain readable opaque/high-contrast backgrounds and safe-area padding across both dark and light themes.

### Requirement 7

**User Story:** As a maintainer, I want all native UX enhancements to stay within the existing PWA, accessibility, and five-tab constraints.

#### Acceptance Criteria

1. WHEN any new JavaScript module is added under `public/js/` THEN `public/sw.js` `APP_SHELL` SHALL include that module and `VERSION` SHALL be bumped beyond `pandora-v10`.
2. THE SYSTEM SHALL keep the existing five-tab bottom navigation (`Movies`, `TV`, `Search`, `Torrents`, `Settings`) and SHALL NOT add a sixth tab.
3. WHEN interactive controls are added or updated (clear button, password visibility toggle, compact detail bar actions, undo button, sheet controls) THEN every target SHALL be at least 44×44 px with a visible keyboard focus style and an accessible name.
4. WHEN `prefers-reduced-motion: reduce` is active THEN route fades, bottom-sheet exit slides, progress bar animations, toast slides, and haptics SHALL all be disabled or instant.
5. THE SYSTEM SHALL keep all text inputs at font size ≥ 16 px on phones and SHALL introduce zero new runtime dependencies and zero build/bundler steps.

### Requirement 8

**User Story:** As a maintainer, I want the native UX optimizations verified with property tests, static checks, and real-browser checks before shipping, with docs kept in sync.

#### Acceptance Criteria

1. WHEN `bun test` and `bun run typecheck` run THEN all new correctness-property tests (`CP34`–`CP42`), regression tests, and existing tests SHALL pass.
2. WHEN static verification runs THEN JavaScript syntax checks for every `public/js/**/*.js` file and `bun run build` SHALL pass.
3. WHEN browser verification runs in real Chrome via Interceptor at 390×844, 360×800, 430×932, 768, and 1280 px THEN immersive detail header, nav transitions, active-tab re-tap, browse cache/scroll restore, search URL sync, sheet drag/close/focus, torrent reconciliation/stale-error banner, watchlist undo, settings dirty save bar, install banner TTL, toast cap/offset, 44×44 targets, 16 px inputs, reduced motion, and zero console errors SHALL all be verified.
4. WHEN the feature ships THEN `README.md`, `AGENTS.md`, and `docs/PLAN.md` SHALL be updated to describe the shipped native UX behavior and new modules/cache version.
