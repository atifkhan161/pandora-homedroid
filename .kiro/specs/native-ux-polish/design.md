# Design Document

## Overview

This spec upgrades Pandora HomeDroid from a solid mobile web app to a genuinely **native-feeling** mobile PWA without adding any frameworks, bundlers, runtime dependencies, or a sixth bottom tab. All changes stay inside the existing frontend stack (vanilla ES modules in `public/js/`, Basecoat CSS 1.5.2 tokens, custom CSS in `public/css/app.css`, hand-written `public/sw.js`).

Key pillars:

1. **Immersive Detail Screen**: Hide the redundant global `"Movie"`/`"TV Show"` header on detail routes so the full-bleed hero fills the top safe area with a single circular floating back button, cross-fading to a compact blurred title bar (back + title + bookmark) only after scrolling past the hero threshold.
2. **Native Navigation & Instant Back**: Classify route transitions (`push`, `pop`, `fade`, `none`), support active-tab re-tap (scroll-to-top / pop-to-root), share a bounded LRU session cache across browse mounts so Back restores exact scroll positions instantaneously, prefetch detail data on `pointerdown`, sync Search query/type to the URL with an inline clear button, and ensure unique active `view-transition-name` values on poster→detail transitions.
3. **Fluid Bottom Sheets**: Drag from handle, header, or body top (`scrollTop === 0`); velocity flick-to-dismiss and rubber-band resistance; proportional backdrop fade; slide-down exit animation; calm initial focus without a harsh `×` focus ring.
4. **Smooth, Resilient Torrents**: In-place card reconciliation by `hash` during 3 s polling, non-destructive stale-data error banner on transient poll glitches, clean hiding of transfer polling chrome on the Plugins tab with haptics, semantic dot/icon indicators replacing raw emojis (`🟢`/`🔴`), and `tabular-nums` on dynamic metrics.
5. **Instant Watchlist Undo & Uncluttered Settings**: Optimistic watchlist tile removal with Undo toast (`PUT` restore) and failure rollback; dirty-state-aware Settings floating Save/Reset bar; 44×44 visibility toggle for typed secret inputs only (never exposing stored server secrets).
6. **Shell Chrome, Install Banner & Touch Polish**: Single-line install banner hidden on detail routes with `localStorage` cooldown TTL; toast queue capped at 2 with swipe-down dismiss and dynamic clearance above the detail sticky CTA; `user-select: none` / `-webkit-touch-callout: none` on interactive chrome; standalone contrast polish.

## Architecture

```mermaid
flowchart TB
  Shell["app-shell.js\n(header, tab-bar, install TTL, toast host, live region)"]
  Router["router.js\n(classifyNavDirection, planTabTap, scroll restore)"]
  UX["public/js/ux.js\n(pure DOM-free UX helpers: nav, cache, search URL, drag, reconcile, dirty, banner, toast queue)"]

  Shell --> Router
  Router --> Browse["browse.js\n(shared LRU listCache)"]
  Router --> Search["search.js\n(URL sync + clear button)"]
  Router --> Detail["detail-page.js\n(immersive hero + compact scroll bar)"]
  Router --> Watchlist["watchlist.js\n(optimistic remove + Undo toast)"]
  Router --> Torrents["torrents.js\n(in-place reconcile + stale error banner)"]
  Router --> Settings["settings.js\n(dirty-aware save bar + password reveal)"]

  Browse --> Poster["poster-card.js\n(pointerdown prefetch + active VT name)"]
  Detail --> Sheet["bottom-sheet.js\n(header/body-top drag, flick, exit anim, calm focus)"]
  Torrents --> Icons["icons.js / CSS dots\n(replace raw emojis, tabular-nums)"]
  UX -. tested by .-> Tests["tests/property/native-ux.test.ts (CP34–CP42)"]
  SW["public/sw.js\n(APP_SHELL + VERSION bump)"] -. precaches .-> UX
```

Detail header scroll cross-fade and sheet drag lifecycles:

```mermaid
sequenceDiagram
  participant User
  participant Page as detail-page.js
  participant Bar as compact detail bar
  participant Sheet as bottom-sheet.js

  User->>Page: Open /movie/:id
  Page->>Page: Global app-header hidden; hero fills top safe area
  Page->>Bar: hidden/opacity=0 (single floating back button visible)
  User->>Page: Scroll past hero threshold
  Page->>Bar: reveal compact bar (back + title + bookmark); fade floating back
  User->>Page: Tap Find Torrents
  Page->>Sheet: open() — focus sheet dialog/heading (tabindex=-1)
  User->>Sheet: Flick downward from header or body top
  Sheet->>Sheet: rubber-band / proportional backdrop opacity
  Sheet->>Sheet: slide-down exit animation → dialog.close() → restore focus
```

## Components and Interfaces

### New pure helper module: `public/js/ux.js`

DOM-free, pure exports so every policy is directly property-tested in Bun (`tests/property/native-ux.test.ts`) without mocking browsers:

| Export | Responsibility |
|---|---|
| `classifyNavDirection({ from, to, historyAction, replace })` | Returns `"push"`, `"pop"`, `"fade"`, or `"none"`. Peer tab switches and same-section filter changes (`movies↔movies`, `tv↔tv`) return `"fade"`; list/search/watchlist → detail returns `"push"`; browser history pop returns `"pop"`; replace/same route returns `"none"`. |
| `planTabTap({ tabId, activeTabId, currentPath, tabRootHref, scrollY })` | Returns `"scroll-top"`, `"navigate-root"`, `"noop"`, or `"navigate"`. |
| `createBoundedCache(maxEntries = 12)` | LRU-style `Map` wrapper supporting `get` (refreshes recency), `set` (evicts least-recently-used when exceeding `maxEntries`), `has`, `delete`, `clear`, `size`. |
| `parseSearchParams(search)` / `serializeSearchParams({ q, type })` | Normalizes `?q=&type=` (`"movie"` default, trims whitespace, omits empty `q`). |
| `resolveSheetDrag({ dy, velocityY, startSnap, height, allowHalf })` | Pure drag physics: returns `{ translateY, backdropOpacity, outcome }` where `outcome` is `"drag"`, `"close"`, `"snap-half"`, or `"snap-full"`. Uses rubber-band resistance for negative `dy` past top snap and triggers close when `dy > distanceThreshold` OR `velocityY > velocityThreshold`. |
| `reconcileTorrentKeys(prevHashes, nextRows)` | Computes `{ order, added, updated, removed }` preserving identity and order with zero duplicates or dropped hashes. |
| `isSettingsDirty(formValues, clearFlags)` | Returns `true` iff any field has non-whitespace content or any clear flag is `true`. |
| `shouldShowInstallBanner({ isStandalone, isDetailRoute, dismissedAt, now, ttlMs })` | Pure install-banner eligibility gate (7-day default cooldown `INSTALL_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000`). |
| `enqueueToastState(queue, nextToast, maxVisible = 2)` | Appends `nextToast` and returns `{ queue, evicted }` capped at `maxVisible` (oldest evicted first). |

### Existing modules updated

| Module | Changes |
|---|---|
| `public/js/app.js` | Pass `isDetail` flag to `shell.setHeaderHidden(isDetail)` so global `app-header` hides on `/movie/:id` and `/tv/:id`; wire `onTabTap` using `planTabTap` for scroll-to-top / pop-to-root; pass `isDetail` into `shell.setDetailRoute(isDetail)` to hide install banner and offset toasts above the sticky CTA. |
| `public/js/components/app-shell.js` | Add `setHeaderHidden(hidden)` and `setDetailRoute(isDetail)` (toggles `.is-detail` on `#app-shell`, sets `--toast-bottom-offset`); switch install banner dismissal from `sessionStorage` to `localStorage` timestamp (`pandora-install-dismissed-at`) evaluated via `shouldShowInstallBanner`; keep install banner single-line and hidden on detail routes. |
| `public/js/router.js` | Compute direction with `classifyNavDirection` instead of defaulting every push to `"push"`; keep `replace` silent (`"none"`); call `scrollTo` only after cached content is mounted so restored scroll lands accurately. Add `setActiveViewTransition(cardEl)` helper hook so only the navigated poster card carries `view-transition-name`. |
| `public/js/components/transitions.js` | Add support for `data-nav-direction="fade"` CSS cross-fade rules alongside `"push"`/`"pop"`, while honoring `prefers-reduced-motion: reduce`. |
| `public/js/components/poster-card.js` | Remove static per-card `view-transition-name` on all cards; assign it only to the active tapped card (cleared after transition/pop). Add `pointerdown` prefetch hook with an in-memory set/TTL so repeated presses never spam TMDB. |
| `public/js/pages/browse.js` | Share a module-level `browseListCache = createBoundedCache(12)` across mounts so returning from detail renders cached items immediately and restores scroll position cleanly. |
| `public/js/pages/search.js` | Sync `{ q, type }` via `history.replaceState` using `serializeSearchParams`/`parseSearchParams`; add accessible 44×44 clear button (`×`) inside the search bar that clears query, URL params, and refocuses the input. |
| `public/js/pages/detail-page.js` | Render immersive hero with top safe-area floating `.detail-back` button AND a compact blurred sticky top bar (`.detail-compact-bar`, initially hidden/inert) containing back button, truncated title, and bookmark toggle; toggle visibility via scroll threshold (`IntersectionObserver` on a hero sentinel, fallback scroll listener) so exactly one back control is visible at any scroll position. Clear per-card transition name after navigation. Add a small prefetch helper export (`prefetchDetail(mediaType, id)`) consuming the existing TMDB API proxy cache. |
| `public/js/components/bottom-sheet.js` | Extend pointer drag initiation to `.bottom-sheet__handle`, `.bottom-sheet__header`, and `.bottom-sheet__body` when `scrollTop <= 0`; track velocity (`dy/dt`) using recent pointer samples; apply `resolveSheetDrag` rubber-band resistance and `--sheet-backdrop-opacity` variable; animate slide-down exit (`is-closing`, 220 ms spring, instant under reduced motion) before `dialog.close()`; focus the sheet container (`tabindex="-1"`, outline suppressed only when opened by pointer) instead of auto-focusing the `×` close button. |
| `public/js/components/torrent-sheet.js` | Replace raw `🟢`/`🔴` emojis with crisp CSS dot indicators + accessible text (`aria-label` or screen-reader span); apply `tabular-nums` utility class on sizes/seeders/leechers. |
| `public/js/pages/torrents.js` | Maintain a `Map<hash, cardEntry>` and reconcile in-place using `reconcileTorrentKeys` on each 3 s poll so progress bar widths animate smoothly without replacing nodes; on background poll errors when `hasLoaded && torrents.length > 0`, show a non-destructive inline retry banner while preserving the visible list; hide transfer polling status/refresh row on the Plugins tab; fire `haptic(6)` on Torrents/Plugins tab switches; replace raw `🟢`/`🔴` emojis with semantic dot indicators and apply `tabular-nums`. |
| `public/js/pages/watchlist.js` | Optimistically remove the tile immediately on remove tap while tracking in-flight `removing` keys; show a toast with `actionLabel: "Undo"` that calls `api.watchlistAdd` with the saved snapshot; on DELETE failure, restore the removed item at its original index and show an error toast. |
| `public/js/pages/settings.js` | Drive `.settings-savebar` visibility/state from `isSettingsDirty` (hidden/collapsed off-canvas or non-blocking when clean, smoothly revealed when dirty); add 44×44 eye/eye-off visibility toggle button next to secret inputs (`tmdbCredential`, `qbtApiKey`, `qbtPassword`) that toggles `input.type` between `"password"` and `"text"` strictly for locally typed input (inputs remain empty for saved values). |
| `public/js/components/toast.js` | Enforce max visible queue cap (`enqueueToastState`, max 2, oldest dismissed); add pointer drag swipe-down dismissal on `.toast` elements (instant under reduced motion). |
| `public/js/icons.js` | Add inline Lucide `eye` and `eye-off` icons for Settings password visibility toggle. |
| `public/css/app.css` | Styles for: `.app-header.is-hidden` / immersive `.detail-hero` safe-area bleed / `.detail-compact-bar`, `fade` view-transition keyframes, `.bottom-sheet.is-closing` + dynamic `--sheet-backdrop-opacity` + calm dialog focus, `.torrents-stale-banner`, semantic `.metric-dot--seed` / `.metric-dot--leech`, `tabular-nums` helper rules, single-line `.install-banner` hidden on `.is-detail`, `--toast-bottom-offset` for detail sticky CTA clearance, `.search-clear` + `.settings-secret-wrap`, `.settings-savebar.is-clean`, `user-select: none` / `-webkit-touch-callout: none` on interactive chrome, standalone contrast polish, and reduced-motion overrides for every new animation. |
| `public/sw.js` | Add `/js/ux.js` to `APP_SHELL` and bump `VERSION` beyond `pandora-v10` (e.g., `pandora-v11`). |

No backend routes or persistence schemas change; all TMDB/qBittorrent/watchlist/settings APIs stay identical.

## Data Models

### Session browse cache entry (client memory only)

```js
// Keyed by browse list key (e.g. "movie:trending-week" or "tv:discover:{...}")
// Stored in createBoundedCache(12) — evicted LRU on overflow.
{
  key: string,
  items: object[],
  page: number,
  totalPages: number,
  totalResults: number,
  exhausted: boolean,
  status: "idle" | "loading" | "ready" | "error",
  error: string | null,
}
```

### Install banner dismissal (device `localStorage`)

- Key: `pandora-install-dismissed-at`
- Value: Unix epoch milliseconds string (e.g. `"1798566876000"`). Missing/invalid values evaluate as not dismissed.
- Default cooldown TTL: 7 days (`604_800_000` ms).

### Sheet drag input/output (`resolveSheetDrag`)

```js
// Input: { dy, velocityY, startSnap, height, allowHalf }
// Output: { translateY: number, backdropOpacity: number, outcome: "drag"|"close"|"snap-half"|"snap-full" }
```

- Distance close threshold: `Math.min(140, height * 0.28)` for `"full"` (when no `"half"` snap) or `100` for `"half"`.
- Velocity flick-to-dismiss threshold: `velocityY > 0.65` (px/ms) when `dy > 32`.
- Upward rubber-band damping factor: `0.25` when already at top snap (`"full"`).
- `backdropOpacity`: clamped linear interpolation from `1` (at `dy <= 0`) to `0` (at `dy >= height`).

### Torrent reconciliation output (`reconcileTorrentKeys`)

```js
{
  order: string[],   // exact hash order of nextRows (unique)
  added: string[],   // hashes present in nextRows, absent in prevHashes
  updated: string[], // hashes present in both
  removed: string[], // hashes present in prevHashes, absent in nextRows
}
```

## Error Handling

| Failure | Behavior |
|---|---|
| Detail `pointerdown` prefetch fails | Swallowed silently; navigating to detail performs normal load with existing error/retry UI. |
| Browse cache misses or evicted | Transparently fetches page 1 from `/api/tmdb/*` as before. |
| Search URL has malformed `?type=` or blank `?q=` | `parseSearchParams` falls back to `{ q: "", type: "movie" }`; never crashes. |
| Background torrent poll fails when valid data exists | Keep existing cards and speed stats visible; show `.torrents-stale-banner` with manual Retry button; clear banner on next successful poll. |
| Initial torrent load fails (no data yet) | Existing full error state with Retry / Settings link. |
| Watchlist optimistic remove `DELETE` fails | Reinsert item at its original index, remove from `removing` set, show error toast. |
| Watchlist Undo `PUT` fails | Show error toast `"Could not restore title. Try again."` and refresh list state cleanly. |
| `localStorage` unavailable (private mode) | Install banner falls back to in-memory session dismissal; theme/recents continue safely. |
| `startViewTransition` unsupported or rejected | `runViewTransition` falls back to instant DOM update with zero thrown errors. |
| `visualViewport` unavailable | Bottom sheet keeps CSS `dvh` fallback height safely. |

## Testing Strategy

### Correctness properties

New properties continue the repository sequence from `CP34` and live in `tests/property/native-ux.test.ts` (plus `pwa.test.ts` for `CP42`'s service worker invariant).

| ID | Property | Shape | Requirements | Test file |
|---|---|---|---|---|
| CP34 | `classifyNavDirection` never returns `"push"`/`"pop"` for peer tab switches or same-section filter changes; list→detail returns `"push"`; browser pop returns `"pop"`; replace/identical returns `"none"` | Invariant | 2.1, 2.2 | `native-ux.test.ts` |
| CP35 | `planTabTap` returns `"scroll-top"` when active and `scrollY > 0`, `"navigate-root"` when active at top of nested route, `"noop"` at top of root, and `"navigate"` when inactive | Invariant | 2.3, 2.4 | `native-ux.test.ts` |
| CP36 | `createBoundedCache` never exceeds `maxEntries`, preserves most-recently-accessed keys on LRU eviction, and returns `undefined` for missing/evicted keys | Stateful model | 2.5 | `native-ux.test.ts` |
| CP37 | `parseSearchParams` / `serializeSearchParams` round-trip valid `{ q, type }`, normalize whitespace-only queries to `""`, and coerce unknown types to `"movie"` | Round-trip + invariant | 2.7 | `native-ux.test.ts` |
| CP38 | `resolveSheetDrag` always clamps upward drag with damping, keeps `backdropOpacity` in `[0, 1]`, dismisses when displacement OR flick velocity exceeds threshold, and otherwise snaps back | Invariant | 3.2, 3.3 | `native-ux.test.ts` |
| CP39 | `reconcileTorrentKeys` returns exact unique hash order matching `nextRows`, partitions `added`/`updated`/`removed` cleanly, and never drops or duplicates hashes across poll sequences | Stateful model | 4.1 | `native-ux.test.ts` |
| CP40 | `isSettingsDirty` returns `false` iff all fields are empty/whitespace and no clear flags are true, matching `buildSettingsPayload` non-emptiness | Oracle / invariant | 5.3, 5.4 | `native-ux.test.ts` |
| CP41 | `shouldShowInstallBanner` is `false` on detail routes, `false` in standalone mode, `false` when dismissed within `ttlMs`, and `true` once `now - dismissedAt >= ttlMs` | Invariant | 6.1, 6.2 | `native-ux.test.ts` |
| CP42 | `enqueueToastState` never exceeds `maxVisible` and evicts oldest first; `public/sw.js` `APP_SHELL` includes `/js/ux.js` and every `public/js` module with `VERSION > 10` | Invariant | 6.4, 7.1, 7.2 | `native-ux.test.ts`, `pwa.test.ts` |

### Property tests first

1. Write `tests/property/native-ux.test.ts` with `fast-check` properties `CP34`–`CP42` using constrained arbitraries (~100 runs each) and no browser globals.
2. Extend `tests/property/pwa.test.ts` to assert `/js/ux.js` is precached and `VERSION > 10`.
3. Confirm new tests fail red before implementing `public/js/ux.js` and updating modules.
4. Add plain example regression tests for: detail route hiding global header, search clear resetting URL params, stale torrent poll keeping prior rows visible, watchlist Undo restoring removed entry, and `resolveSheetDrag` fast flick closing even at short displacement.

### Unit, static, and build checks

- `bun test` — all existing tests plus `CP34`–`CP42`.
- `bun run typecheck` — backend, scripts, and tests.
- Syntax check every `public/js/**/*.js` file with `node --check` or `bun build --no-bundle`.
- `bun run build` — verify `public/vendor/basecoat/` assets exist.

### Browser verification (real Chrome via Interceptor)

Verify at **390×844** (primary), **360×800**, **430×932**, then **768** and **1280** against local stub TMDB/qBittorrent servers:

- Detail page shows full-bleed hero with single floating back button; compact blurred bar with title + back + bookmark reveals on scroll (no duplicate back button at any scroll offset).
- Peer tabs and filter chips cross-fade; list→detail pushes; active-tab re-tap scrolls to top / returns to root; Back from detail restores browse list and scroll position instantaneously.
- Search syncs `?q=&type=` and restores on Back; 44×44 clear button resets query and URL.
- Torrent & Discover bottom sheets drag from handle/header/body-top, fade backdrop, flick-dismiss, animate closed, and open with no harsh `×` focus ring.
- Torrents page updates progress smoothly in place across polls, keeps stale list + retry banner on simulated poll error, hides polling chrome on Plugins tab, shows crisp dot indicators + tabular numerals.
- Watchlist remove is instant with working Undo toast; Settings Save/Reset bar stays unobtrusive when clean, reveals when dirty, and password eye toggle reveals typed input only.
- Install banner is single-line, hidden on detail pages, and stays dismissed across reload within TTL; toasts clear the detail sticky CTA and cap at 2.
- All interactive targets ≥ 44×44 px, all inputs ≥ 16 px, no sixth tab, reduced-motion disables animations/haptics, zero console errors, updated screenshots captured.
