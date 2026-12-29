# Design Document

## Overview

This spec adds three cohesive capabilities to Pandora HomeDroid using its existing vanilla-JS + Basecoat + Bun 1.3.0 zero-dependency stack:

1. **Full Torrent Control** — Delete torrent (with explicit confirmation and unchecked-by-default `"Also delete downloaded files"`), torrent detail bottom sheet (metadata + copy magnet + individual file priority toggles), direct magnet/URL add sheet, Pause All / Resume All, Alt Speed / Turtle Mode toggle, and client-side quality/size filter pills + sort inside the Find Torrents sheet.
2. **Smart Auto-Search Fallback** — When a single-plugin search (e.g., default `yts`) returns 0 filtered matches, offer a one-tap `"Search all plugins"` action plus an optional device-level `"Auto-search all if empty"` toggle guarded so fallback executes at most once per search submission (never loops).
3. **Richer TMDB Discovery & Detail Screens** — Surface existing `details.videos` (best YouTube trailer picked safely, lazy-loaded inside a sheet/external link) and `details.externalIds` (`imdbId` + TMDB link); add allowlisted backend proxies for recommendations (`/api/tmdb/:type/:id/recommendations`), TV season episodes (`/api/tmdb/tv/:id/season/:season`), and person filmography (`/api/tmdb/person/:id` → `/person/:id` page); support tapping any episode to launch Find Torrents prefilled with `Title S01E03`.

All existing constraints hold: no new dependencies, no bundler, five-tab bottom navigation unchanged, secrets stay server-side, ≥ 44×44 px touch targets, ≥ 16 px inputs, and full `prefers-reduced-motion` safety.

## Architecture

```mermaid
flowchart LR
  subgraph Client["Frontend (vanilla ES modules)"]
    Torrents["torrents.js\n(bulk actions, turtle mode, add sheet)"]
    TDetail["torrent-detail-sheet.js\n(meta, files priority, delete confirm)"]
    TSheet["torrent-sheet.js\n(quality/size filter, sort, smart fallback)"]
    Detail["detail-page.js\n(trailer, links, recs carousel, episodes, providers, collection)"]
    Person["pages/person.js\n(/person/:id filmography)"]
    Collection["pages/collection.js\n(/collection/:id franchise)"]
    Calendar["pages/calendar.js\n(/calendar upcoming watchlist)"]
    Lib["public/js/torrents-meta.js,\ndiscovery.js & smart-discovery.js (pure helpers)"]
  end

  subgraph Server["Backend (Bun 1.3.0 TypeScript)"]
    RQbt["routes/qbt.ts"] --> Qbt["lib/qbt.ts"]
    RTmdb["routes/tmdb.ts"] --> Tmdb["lib/tmdb.ts + cache.ts"]
  end

  Torrents --> RQbt
  TDetail --> RQbt
  TSheet --> RQbt
  Detail --> RTmdb
  Person --> RTmdb
  Collection --> RTmdb
  Calendar --> RTmdb
  Tmdb -->|"api.themoviedb.org"| TMDB[(TMDB)]
  Qbt -->|"/api/v2/*"| QBT[(qBittorrent)]
```

Smart plugin fallback state machine in `torrent-sheet.js`:

```mermaid
stateDiagram-v2
  [*] --> SearchingPlugin: user opens sheet / submits query
  SearchingPlugin --> Results: results > 0
  SearchingPlugin --> EmptyAll: plugin === "all" & results === 0
  SearchingPlugin --> CheckFallback: plugin !== "all" & results === 0
  CheckFallback --> AutoFallback: autoFallback enabled & !fallbackUsed
  CheckFallback --> OfferFallback: autoFallback off or fallbackUsed
  AutoFallback --> SearchingAll: fallbackUsed = true, plugin = "all"
  OfferFallback --> SearchingAll: user taps "Search all plugins"
  SearchingAll --> Results: results > 0
  SearchingAll --> EmptyAll: results === 0
```

## Components and Interfaces

### New / updated server routes & lib functions

| Module | Change | Key routes / exports |
|---|---|---|
| `server/lib/qbt.ts` | Add WebUI API v2 wrappers | `deleteTorrent(hash, deleteFiles)`, `pauseAll()`, `resumeAll()`, `setAltSpeedMode(enabled)`, `getAltSpeedMode()`, `torrentFiles(hash)`, `setFilePriority(hash, ids, priority)`, `addTorrentUrl(url, opts?)`, `validateTorrentAddUrl(raw)`. Extend `transferInfo()` to include `altSpeedEnabled: boolean` and `torrents()` rows to include `ratio`, `savePath`, `magnetUri`, `addedOn`, `tracker`. |
| `server/routes/qbt.ts` | Dispatch new endpoints with strict validation & existing JSON error shape | `POST /api/qbt/add` (`{ url, category?, savePath? }`), `POST /api/qbt/torrents/all/:action` (`pause`\|`resume`), `POST /api/qbt/transfer/speed-mode` (`{ enabled: boolean }`), `GET /api/qbt/torrents/:hash/files`, `POST /api/qbt/torrents/:hash/file-priority` (`{ ids: number[], priority: 0\|1 }`), `POST /api/qbt/torrents/:hash/delete` (`{ deleteFiles?: boolean }`). |
| `server/lib/match.ts` | Accept optional `episode?: number` in `filterAndRank` so `S01E03` queries boost exact episode matches and reject mismatched episode numbers when an episode is explicitly specified. | `filterAndRank(rows, { title, year?, season?, episode? })` |
| `server/lib/tmdb.ts` | Add allowlisted endpoints & pure normalizers (5-min TTL cache; 1-h TTL for watch providers) | `recommendations(type, id)`, `season(tvId, seasonNumber)`, `person(id)`, `watchProviders(type, id, region)`, `collection(id)`, `normalizeEpisodes(raw)`, `normalizePerson(raw)`, `normalizeWatchProviders(raw, region)`, `normalizeCollection(raw)`. Extend `normalizeDetails` for movies with `collection: { id, name, posterPath, backdropPath } \| null` and TV with `nextEpisodeToAir: { seasonNumber, episodeNumber, name, airDate } \| null`. Extend `MOVIE_DISCOVER_PARAMS` & `TV_DISCOVER_PARAMS` with `with_runtime.lte`, `with_original_language`, `without_genres`, `with_watch_providers`, `watch_region`. |
| `server/routes/tmdb.ts` | Dispatch allowlisted routes | `GET /api/tmdb/movie/:id/recommendations`, `GET /api/tmdb/tv/:id/recommendations`, `GET /api/tmdb/tv/:id/season/:seasonNumber`, `GET /api/tmdb/person/:id`, `GET /api/tmdb/:mediaType/:id/watch-providers?region=XX`, `GET /api/tmdb/collection/:id`. |
| `server/lib/settings.ts` & `server/routes/settings.ts` | Persist non-secret `watchRegion` preference (default `"US"`, validated `^[A-Z]{2}$`) inside `settings.json` outside the checkout. | `watchRegion` field exposed safely in `GET /api/settings` & writable via `PUT /api/settings`. |

### New / updated frontend modules

| Module | Responsibility |
|---|---|
| `public/js/torrents-meta.js` *(new, pure)* | `parseTorrentReleaseMeta(fileName)` (resolution `4K`/`1080p`/`720p`/`other`, codec `hevc`/`x264`/`other`), `filterAndSortTorrentResults(rows, { quality, maxSizeGb, sortBy })`, `planSearchFallback({ selectedPlugin, resultCount, outcome, autoFallback, fallbackUsed })`, `validateDirectAddUrl(raw)`. |
| `public/js/discovery.js` *(new, pure)* | `pickBestTrailer(videos)` (safe YouTube key validation `^[A-Za-z0-9_-]{11}$`, prefers `Official Trailer` > `Trailer` > `Teaser` > first YouTube video), `buildExternalLinks({ mediaType, id, externalIds })` (IMDb `^tt\d+$` + TMDB), `buildEpisodeQuery(title, season, episode)` (`Title S01E03`), `filterPersonCredits(credits, filterKey)`. |
| `public/js/components/torrent-detail-sheet.js` *(new)* | Bottom sheet for an active torrent: metadata rows, copy magnet button, files list with priority toggles (`0` skip / `1` download), delete section with confirmation + unchecked-by-default `"Also delete downloaded files"` toggle. |
| `public/js/pages/person.js` *(new)* | `/person/:id` page: headshot/avatar, name, department, expandable biography, `All` / `Movies` / `TV` segmented filter, poster grid linking back to movie/TV details. |
| `public/js/pages/torrents.js` | Add toolbar actions: **Add**, **Pause All** / **Resume All**, and **Turtle Mode** toggle; open `torrent-detail-sheet` when tapping a torrent card outside its pause/resume button; handle deletion smoothly from the reconciled card map. |
| `public/js/components/torrent-sheet.js` | Add quality pills (`All`, `4K`, `1080p`, `720p`), max-size pills (`Any`, `≤ 2 GB`, `≤ 5 GB`, `≤ 10 GB`), sort selector (`Seeders` / `Size`), reset-filters empty state, `"Search all plugins"` button + persisted `"Auto-search all if empty"` toggle powered by `planSearchFallback`, and optional `episode` parameter forwarded to `/api/qbt/search`. |
| `public/js/pages/detail-page.js` | Add **Watch Trailer** button (opens bottom sheet with lazy YouTube embed + direct YouTube fallback link), IMDb/TMDB external link chips, **"More Like This"** horizontal poster carousel, clickable cast cards linking to `/person/:id`, and expandable TV episode list per selected season with per-episode **Find** button (`S01E03`). |
| `public/js/router.js`, `public/js/app.js` | Register `/person/:id` (`segmentRules: { id: { pattern: /^\d+$/ } }`), title `"Person"`, treat `person` as a hierarchical detail route (`push`/`pop`, hide global header or show compact back button cleanly — keep five bottom tabs unchanged). |
| `public/js/api.js` | Add wrappers: `qbtAdd`, `qbtBulkAction`, `qbtSetSpeedMode`, `qbtTorrentFiles`, `qbtSetFilePriority`, `qbtDeleteTorrent`, `tmdbRecommendations`, `tmdbSeason`, `tmdbPerson`. |
| `public/js/icons.js`, `public/css/app.css` | Add inline Lucide icons (`turtle`/`gauge`, `copy`, `external-link`, `play-circle` as needed); styles for torrent detail sheet, file rows, delete confirmation, quality/size pill bar, fallback notice, trailer sheet, episode list, recommendations carousel, person header. |
| `public/sw.js` | Add `/js/torrents-meta.js`, `/js/discovery.js`, `/js/smart-discovery.js`, `/js/components/torrent-detail-sheet.js`, `/js/pages/person.js`, `/js/pages/collection.js`, and `/js/pages/calendar.js` to `APP_SHELL` and bump `VERSION` beyond `pandora-v12` (`pandora-v13`). `/api/qbt/*` remains network-only. |
| `public/js/smart-discovery.js` *(new, pure)* | `normalizeWatchRegion(raw)` (`^[A-Z]{2}$` fallback `"US"`), `pickSurpriseItem(pool, { lastKey, random })`, `buildReleaseCalendar(detailsList, { todayIso })` (groups upcoming movie releases and TV `nextEpisodeToAir` chronologically), `sanitizePowerDiscoverFilters(filters)` (keeps `with_genres` and `without_genres` disjoint, validates runtime/language/provider/region). |
| `public/js/pages/collection.js` *(new)* | `/collection/:id` page: franchise hero banner, overview, chronologically ordered movie list with Watchlist badge indicators and links to `/movie/:id`. |
| `public/js/pages/calendar.js` *(new)* | `/calendar` page: fetches saved Watchlist + TMDB details, groups upcoming movie releases & next TV air dates chronologically, handles empty state and partial-failure notice cleanly. |
| `public/js/pages/browse.js` & `public/js/pages/watchlist.js` | Add **Surprise Me** button opening a lightweight quick-pick bottom sheet (`Open`, `Pick another`) powered by `pickSurpriseItem`; extend Discover bottom sheet in `browse.js` with Max runtime, Original language, Exclude genres, and Watch provider controls. |
| `public/js/pages/settings.js` | Add **Watch region** selector (2-letter ISO code, default `"US"`) saved via `PUT /api/settings` for watch providers and Discover filtering. |

## Data Models

### qBittorrent extended transfer & torrent payloads

```ts
interface QbtTransferInfo {
  downloadSpeed: number;
  uploadSpeed: number;
  freeSpace: number | null;
  altSpeedEnabled: boolean; // GET /api/v2/transfer/speedLimitsMode === 1
}

interface QbtTorrentFile {
  index: number;
  name: string;
  size: number;
  progress: number; // 0..1
  priority: number; // 0 = skip, 1 = normal, 6/7 = high/max
}
```

### Direct torrent URL validation (`validateTorrentAddUrl` / `validateDirectAddUrl`)

- Accept only trimmed strings ≤ 4096 chars starting with:
  - `magnet:?` (must contain `xt=urn:btih:` or `xt=urn:btmh:`), OR
  - valid `http:`/`https:` URL with non-empty hostname.
- Reject empty strings, `javascript:`, `file:`, `ftp:`, control characters, or malformed URLs with `400 validation_error`.

### TMDB new normalized shapes

```ts
interface TmdbEpisode {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  runtime: number | null;
  stillPath: string | null;
}

interface TmdbPerson {
  id: number;
  name: string;
  biography: string;
  knownForDepartment: string;
  birthday: string | null;
  placeOfBirth: string | null;
  profilePath: string | null;
  credits: Array<{
    mediaType: "movie" | "tv";
    id: number;
    title: string;
    posterPath: string | null;
    year: number | null;
    rating: number;
    popularity: number;
    character: string;
  }>;
}
```

### Smart fallback state (`planSearchFallback`)

```js
// Input: { selectedPlugin, resultCount, outcome, autoFallback, fallbackUsed }
// Output: { action: "none" | "offer-all" | "auto-all", nextFallbackUsed: boolean }
```

- When `outcome !== "empty"` (or `resultCount > 0`) or `selectedPlugin === "all"` or `outcome === "error"`: returns `{ action: "none", nextFallbackUsed: fallbackUsed }`.
- When `selectedPlugin !== "all"` and `resultCount === 0`:
  - If `autoFallback === true && !fallbackUsed`: returns `{ action: "auto-all", nextFallbackUsed: true }`.
  - Else: returns `{ action: "offer-all", nextFallbackUsed: fallbackUsed }`.

## Error Handling

| Scenario | Server behavior | Client behavior |
|---|---|---|
| Invalid hash, action, priority, or non-integer file indices | `400 validation_error` | Action disabled/reverted + readable error toast |
| Invalid magnet/URL scheme on `POST /api/qbt/add` | `400 validation_error` | Inline error message inside Add sheet; qBittorrent untouched |
| qBittorrent offline during delete/bulk/speed/files | `502`/`503` via existing `toErrorResponse` | Restore prior toggle/state; readable error toast |
| Clipboard API unavailable on copy magnet | — | Show toast with selectable hint / fallback message |
| TMDB recommendations / season episodes fail | `502`/`503` JSON error | Hide recommendations gracefully or show inline Retry in season episodes; main detail page stays intact |
| TMDB person 404 or error | `404` / `502` JSON error | Existing empty-state error panel with Retry + back link |
| Invalid YouTube video key or IMDb ID | Filtered out by `pickBestTrailer` / `buildExternalLinks` | Hide trailer button / IMDb chip rather than emitting unsafe links |
| Fallback search (`plugin: "all"`) returns 0 or fails | Normal response / error | Never triggers a second auto-fallback; shows empty/error state |

## Testing Strategy

### Correctness properties

New properties continue cleanly from **`CP43`** and live in `tests/property/torrents-control.test.ts`, `tests/property/discovery.test.ts`, and `tests/property/pwa.test.ts`.

| ID | Property | Shape | Requirements | Test file |
|---|---|---|---|---|
| CP43 | `validateTorrentAddUrl` / `POST /api/qbt/add` accepts only valid `magnet:?` (with `btih`/`btmh`) or `http(s)` URLs and rejects all other schemes, control chars, or blank inputs with 400 | Invariant | 3.2, 3.3, 8.1 | `torrents-control.test.ts` |
| CP44 | New qBittorrent routes (`delete`, `all/:action`, `speed-mode`, `files`, `file-priority`) enforce strict validation (`0`/`1` priority, integer IDs, `pause`/`resume` enum, boolean `enabled`), return expected status codes (`400`/`405`), and call the exact WebUI API v2 endpoints with `deleteFiles` defaulting to `false` | Invariant + contract | 1.1–1.4, 2.2–2.3, 8.1 | `torrents-control.test.ts` |
| CP45 | `parseTorrentReleaseMeta` never throws or mutates filenames; `filterAndSortTorrentResults` returns only matching resolution/size rows, preserves total order under selected sort (`seeders` desc / `size` asc), and returns all rows under default `"all"` / `"any"` | Invariant | 4.1, 4.2, 4.3 | `torrents-control.test.ts` |
| CP46 | `planSearchFallback` never returns `"auto-all"` when `selectedPlugin === "all"`, never loops (`fallbackUsed === true` never yields `"auto-all"`), and triggers `"auto-all"` iff `autoFallback && !fallbackUsed && resultCount === 0 && selectedPlugin !== "all"` | Stateful model / invariant | 5.1–5.4 | `torrents-control.test.ts` |
| CP47 | `filterAndRank` with an explicit `episode` boosts exact `SxxEyy` matches and rejects clearly mismatched episode tags (while keeping matches without episode numbers) | Invariant | 7.3 | `match.test.ts` |
| CP48 | `pickBestTrailer` only returns safe 11-char YouTube keys and prefers `Official Trailer` > `Trailer` > `Teaser` > other YouTube video; `buildExternalLinks` emits IMDb links only for `^tt\d+$` | Invariant | 6.1, 6.2 | `discovery.test.ts` |
| CP49 | `normalizeEpisodes` and `normalizePerson` produce complete, sorted, deduplicated shapes regardless of missing/malformed TMDB fields; new TMDB routes reject invalid IDs/types/queries with `400` and cache responses | Invariant + contract | 6.3, 7.1, 7.4, 8.1 | `discovery.test.ts` |
| CP50 | `buildEpisodeQuery` produces zero-padded `Title S01E03`; `filterPersonCredits` partitions `All`/`Movies`/`TV` accurately | Invariant | 7.3, 7.5 | `discovery.test.ts` |
| CP51 | `/person/:id` matches route table only for digit IDs; `public/sw.js` `APP_SHELL` includes all new JS modules with `VERSION > 12`; `/api/qbt/*` stays network-only | Invariant | 7.5, 8.2, 8.3 | `frontend.test.ts`, `pwa.test.ts` |
| CP52 | `normalizeWatchProviders` returns deduplicated `flatrate`/`rent`/`buy` entries for valid 2-letter uppercase `watchRegion`; route rejects invalid region/IDs with `400` and caches 1 h | Invariant + contract | 9.1, 9.2, 9.3, 9.4 | `smart-discovery.test.ts` |
| CP53 | `normalizeCollection` sorts parts by release date ascending (undated last) with complete card shapes; movie `normalizeDetails` includes `collection` when present; invalid IDs return `400` | Invariant + contract | 10.1, 10.2, 10.4 | `smart-discovery.test.ts` |
| CP54 | Power Discover allowlist forwards only valid `with_runtime.lte`, `with_original_language`, `without_genres`, `with_watch_providers`, `watch_region`, keeps `with_genres` and `without_genres` disjoint, and rejects invalid values with `400` | Invariant | 11.1, 11.2, 11.4 | `smart-discovery.test.ts`, `tmdb.test.ts` |
| CP55 | `pickSurpriseItem` returns `null` on empty pool, always picks an existing pool item, and never immediately repeats `lastKey` when pool length ≥ 2 | Invariant | 12.1, 12.2, 12.3 | `smart-discovery.test.ts` |
| CP56 | `buildReleaseCalendar` keeps only dates ≥ `todayIso`, orders groups ascending chronologically, separates movie releases and TV `nextEpisodeToAir`, and never throws on malformed entries | Invariant | 13.1, 13.2, 13.3, 13.4 | `smart-discovery.test.ts` |
| CP57 | `/collection/:id` (digit IDs only) and `/calendar` match the route table; `public/sw.js` `APP_SHELL` includes `/js/smart-discovery.js`, `/js/pages/collection.js`, and `/js/pages/calendar.js` with `VERSION > 12` | Invariant | 10.3, 13.1, 13.5 | `frontend.test.ts`, `pwa.test.ts` |

### Property tests first

1. Write red property tests for `CP43`–`CP51` using `fast-check` with constrained generators and stubbed `fetch` (zero live credentials).
2. Confirm red failure before implementing backend/frontend code.
3. Add example regressions for: delete default `deleteFiles: false`, magnet scheme edge cases, fallback loop guard after failed `"all"` search, non-YouTube trailer rejection, and `S01E03` episode matching.

### Static, build, and browser verification

- `bun test`, `bun run typecheck`, syntax check every `public/js/**/*.js`, `bun run build`.
- Real Chrome (`ego-browser`) at **390×844**, **360×800**, **430×932**, **768**, and **1280** against local stub TMDB + qBittorrent servers verifying every new flow, ≥ 44×44 px targets, ≥ 16 px inputs, five-tab bar intact, reduced motion, and zero console errors.
- Sync `README.md`, `AGENTS.md`, and `docs/PLAN.md` once all checks pass.
