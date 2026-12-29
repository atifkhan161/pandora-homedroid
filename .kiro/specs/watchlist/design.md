# Design Document

## Overview

Add one persisted **Watchlist** shared by movie and TV detail pages and a dedicated `/watchlist` page. A 44×44 bookmark toggle on each detail page adds or removes the title; `/watchlist` lists saved entries newest first with All / Movies / TV filtering and per-tile removal. Data lives in `watchlist.json` beside `settings.json`, outside the repository checkout, so Homedroid's `git clean -fdx` redeploy never deletes it.

The feature follows the existing stack: vanilla ES modules + Basecoat on the frontend, TypeScript on Bun 1.3.0 for the backend, no new dependencies, no framework, no bundler. “Bookmarks” and “watchlist” are one feature and one list. Quick-add overlays on every poster card are out of scope for this spec.

## Architecture

```mermaid
flowchart LR
  U[User] --> D[Detail page]
  U --> W[Watchlist page /watchlist]
  U --> H[Header Watchlist action]
  H --> W

  D --> B[Bookmark button]
  B --> A[public/js/api.js]
  W --> A
  A -->|/api/watchlist*| R[server/routes/watchlist.ts]
  R --> S[server/lib/watchlist.ts]
  S --> F[(watchlist.json outside checkout)]
  SW[Service worker] -. network-only .-> A
```

Bookmark mutation flow:

```mermaid
sequenceDiagram
  participant User
  participant Page as Detail page
  participant API as api.js
  participant Route as Watchlist route
  participant Store as watchlist store

  User->>Page: Tap bookmark toggle
  Page->>Page: optimistic state + pending=true
  Page->>API: PUT or DELETE /api/watchlist/:mediaType/:id
  API->>Route: same-origin request
  Route->>Store: validate + atomic read-modify-write
  alt success
    Store-->>Route: entry / removed
    Route-->>Page: 200 JSON
    Page->>Page: pending=false, settle state from server, toast
  else failure
    Route-->>Page: JSON error
    Page->>Page: pending=false, restore prior state, error toast
  end
```

## Components and Interfaces

### Server modules

| Module | Responsibility | Key exports |
|---|---|---|
| `server/lib/watchlist.ts` | External path resolution, load/sanitize, atomic save, upsert/remove/list/status, validation and ordering | `watchlistPath(env)`, `loadWatchlist(opts)`, `getWatchlistEntry(mediaType, id, opts)`, `upsertWatchlistEntry(input, opts)`, `removeWatchlistEntry(mediaType, id, opts)`, `validateWatchlistEntry(...)` |
| `server/routes/watchlist.ts` | Parse `/api/watchlist` and `/api/watchlist/:mediaType/:id`, parse JSON body, validate methods, return JSON responses | `handleWatchlist(req, opts)` |
| `server/app.ts` | Dispatch `/api/watchlist` and `/api/watchlist/*` before the generic API 404; route options include optional `watchlistFilePath` for tests | existing `handleRequest(req, opts)` |

Store options accept `{ env?, filePath?, now? }` so tests can inject a temp path and deterministic clock. Production resolves the path from `env`, matching `settingsPath`: `$PANDORA_DATA_DIR/watchlist.json` when set and outside the repo checkout, else `~/.config/pandora-homedroid/watchlist.json`.

### Frontend modules

| Module | Responsibility |
|---|---|
| `public/js/watchlist.js` | Pure helpers and toggle reducer: `WATCHLIST_FILTERS`, `watchlistKey`, `watchlistEntryFromDetail`, `filterWatchlist`, `createToggleState`, `watchlistToggleReducer`, `normalizeWatchlistFilter` |
| `public/js/components/bookmark-button.js` | Reusable 44×44 toggle button with `aria-pressed`, accessible label, busy/disabled state and icon switch |
| `public/js/pages/watchlist.js` | `/watchlist` page: load list, segmented All/Movies/TV filter, poster grid, remove control, empty/error/loading states |
| `public/js/api.js` | `watchlist()`, `watchlistStatus(mediaType, id)`, `watchlistAdd(mediaType, id, entry)`, `watchlistRemove(mediaType, id)` wrappers |
| `public/js/pages/detail-page.js` | Fetch saved status, render bookmark toggle beside the sticky Find Torrents CTA, optimistic toggle with rollback/toast/haptic |
| `public/js/router.js`, `public/js/app.js` | Register `/watchlist`, add title mapping, render Watchlist header action on Movies/TV/Search without changing the five-tab bar |
| `public/js/icons.js` | Add inline Lucide `bookmark` and `bookmark-check` icons |
| `public/css/app.css` | Tile wrapper/remove overlay positioning, header action sizing, saved/pending visual states, reduced-motion-safe transitions |
| `public/sw.js` | Treat `/api/watchlist*` as network-only; add new JS modules to `APP_SHELL`; bump `VERSION` |

The watchlist tile wrapper uses a poster link plus a **sibling** bookmark/remove button positioned over it. The button is never nested inside the anchor.

### API

All responses use the existing JSON error shape `{ "error": { "code": string, "message": string } }`.

| Route | Method | Body | Success response |
|---|---|---|---|
| `/api/watchlist` | GET | — | `200 { items: WatchlistEntry[] }` newest first |
| `/api/watchlist/:mediaType/:id` | GET | — | `200 { saved: boolean, item?: WatchlistEntry }` |
| `/api/watchlist/:mediaType/:id` | PUT | `{ title, posterPath?, year?, rating? }` | `200 { item: WatchlistEntry, created: boolean }` |
| `/api/watchlist/:mediaType/:id` | DELETE | — | `200 { removed: boolean }` |

Unsupported methods return `405`. Extra path segments, unknown route shapes, or unknown `/api/watchlist/*` paths return `404` with JSON error. Invalid `mediaType`, non-positive/non-integer `id`, malformed JSON, invalid fields and out-of-range values return `400` without changing storage. Client-supplied `addedAt` and unknown fields are ignored.

## Data Models

### Watchlist entry

```ts
type MediaType = "movie" | "tv";

interface WatchlistEntry {
  mediaType: MediaType;
  id: number;            // positive safe integer TMDB id
  title: string;         // trimmed, 1..300 chars
  posterPath: string | null; // <= 500 chars, no control chars
  year: number | null;   // integer 1800..2200
  rating: number | null; // finite number 0..10
  addedAt: string;       // server-assigned ISO-8601 timestamp
}
```

The composite key is `` `${mediaType}:${id}` ``, so the same numeric TMDB id can exist once as a movie and once as a TV show.

### Persisted file (`watchlist.json`)

```ts
interface WatchlistFile {
  version: 1;
  items: WatchlistEntry[];
}
```

- `watchlistPath(env)` must resolve outside the repo checkout. If `PANDORA_DATA_DIR` points inside the checkout, fall back to `~/.config/pandora-homedroid/watchlist.json` as `settingsPath` does.
- Writes create the directory with mode `0700`, write a temp file with mode `0600`, rename it into place, and re-apply `0600` to the final file.
- Loading accepts only `{ version: 1, items: [] }`. Missing or malformed JSON returns `[]`; invalid or duplicate entries are sanitized/deduplicated deterministically. Non-ENOENT read errors propagate to a 500 response.
- Upsert reads the current list, preserves `addedAt` when the key exists, updates the snapshot fields, and for a new key uses `now().toISOString()`. It returns `created: true` only for a new key.
- Remove writes only when an entry was present; an absent key returns `removed: false` without changing the file.
- Listing sorts by `addedAt` descending, tie-breaking by composite key ascending for deterministic order.

### Frontend toggle state

```js
{ saved: false, pending: false, known: true }
```

- `known: false` when the initial status request fails; the button must not render as saved. A successful PUT is idempotent and can establish `saved: true`.
- Actions: `load`, `begin`, `commit`, `fail`, `reset`. `pending` blocks duplicate requests; `fail` restores the pre-request `saved` value.
- `watchlistEntryFromDetail(detail, mediaType)` picks only the fields allowed by the PUT body and normalizes missing/invalid values to `null`.

## Error Handling

| Failure | Server behavior | UI behavior |
|---|---|---|
| Invalid media type/id/body | `400 validation_error`, no file change | Do not send optimistic success; show inline error/toast |
| Malformed JSON body | `400 validation_error`, no file change | Same as above |
| Unsupported method | `405 method_not_allowed` | Not called by app; tests cover backend |
| Unknown watchlist path | `404 not_found` | Not called by app; tests cover backend |
| Missing/malformed file | Load as empty list | Normal empty state |
| Write/rename/read failure | `500 internal_error` via existing `toErrorResponse` | Restore prior toggle state; toast "Could not update watchlist. Try again." |
| Offline/network failure | `api.js` throws `ApiError` `network_error` | Restore prior toggle state; readable error; no cached watchlist mutation |
| Initial status fetch fails on detail | — | Toggle is not shown as saved; add action remains safe because PUT is idempotent |
| Watchlist page load fails | — | Error state with Retry action |

Service worker: `/api/watchlist` and `/api/watchlist/*` are added to `isNetworkOnlyPath` so successful responses and mutations are never served from cache. The watchlist page fetches fresh data on every mount.

## Testing Strategy

### Correctness properties

New properties extend the repository-wide CP sequence and live in `tests/property/watchlist.test.ts` unless noted.

| ID | Property | Shape | Requirements | Test file |
|---|---|---|---|---|
| CP27 | Path always resolves outside the repo; writes are atomic with mode `0600`/dir `0700`; missing or malformed file loads `[]` | Invariant | 3.1, 3.2, 3.3 | `watchlist.test.ts` |
| CP28 | Any add/remove sequence yields unique keys, idempotent duplicate adds/removes, preserved `addedAt`, snapshot refresh on re-add, deterministic newest-first order | Stateful model | 3.4, 3.5, 3.6, 4.3, 4.4 | `watchlist.test.ts` |
| CP29 | Invalid media type/id/body/JSON rejected with 400 and storage unchanged; valid PUT→GET→DELETE round-trips return expected shapes/statuses; 405/404 correct | Invariant + round-trip | 4.1–4.9 | `watchlist.test.ts` |
| CP30 | Filtering partitions All/Movies/TV correctly; composite keys never collide across media types; detail snapshots keep only allowed fields | Invariant | 2.1, 2.2, 1.3 | `watchlist.test.ts` |
| CP31 | Toggle reducer blocks duplicates while pending, settles to the API result, restores the exact prior state on failure, and never marks an unknown status saved | Stateful model | 1.1–1.7 | `watchlist.test.ts` |
| CP32 | `/watchlist` matches the route table; `APP_SHELL` covers every new JS module; `/api/watchlist*` is network-only in the service worker | Invariant | 5.2, 5.4, 5.5 | `frontend.test.ts`, `pwa.test.ts` |

### Property tests first

1. Write `tests/property/watchlist.test.ts` with fast-check properties CP27–CP31 using temp directories, injected clock, and stubbed request/fetch helpers. Use constrained generators rather than `.filter`; keep default ~100 runs.
2. Extend `tests/property/frontend.test.ts` (route) and `tests/property/pwa.test.ts` (`APP_SHELL`/network-only) for CP32.
3. Confirm tests fail for the missing behavior before implementing. Add plain example regressions for same numeric id across movie/TV, corrupt file recovery, status-load failure, and failed toggle rollback.

### Unit and integration checks

- `bun test` — all existing tests plus watchlist property/regression tests.
- `bun run typecheck` — server, scripts, tests.
- JS syntax check every `public/js/**/*.js` file; `bun run build`; confirm vendor assets exist.
- Stubbed fetch/local temp file only; no live TMDB or qBittorrent credentials required.

### Browser verification

Real Chrome through Interceptor against local stubs at **390×844**, **360×800**, **430×932**, then **768** and **1280**:

- add/remove a movie and a TV show from detail; check `aria-pressed` and accessible labels;
- watchlist page lists newest first, filters All/Movies/TV, removes entries, handles empty and error/retry states;
- reload and restart the local server to prove persistence; simulate a failed request to prove UI rollback;
- verify 44×44 minimum targets, visible focus, reduced-motion behavior, zero console errors, and no sixth tab;
- verify `/api/watchlist*` is not cached by the service worker.

### Documentation sync

After implementation passes, update `README.md`, `AGENTS.md`, and `docs/PLAN.md` with the watchlist route, API, storage file, and deployment behavior. Implementation tasks remain untracked here; execution belongs to `tasks.md`.
