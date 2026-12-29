# Requirements Document

## Introduction

Pandora HomeDroid currently supports browsing movies and TV shows, saving a watchlist, searching torrents via qBittorrent plugins, adding results with one tap, and pausing/resuming active transfers. However, three high-value gaps remain for everyday use on a Homedroid Android phone server:

1. **Full Torrent Control**: Users cannot delete torrents (or free disk space by deleting files), inspect torrent details or skip unwanted files inside a season pack, paste a magnet/URL directly, pause/resume all transfers, toggle a bandwidth-saving Turtle Mode, or filter/sort Find Torrents results by quality (`4K`/`1080p`/`720p`) and size.
2. **Richer TMDB Discovery & Detail Screens**: The backend already normalizes `externalIds` (`imdbId`), `videos`, and cast `id`s, yet the detail UI shows none of them. Users also cannot browse TV episodes to search for a specific episode (`Show S01E03`), explore **"More Like This"** recommendations, or tap a cast member to view their filmography.
3. **Smart Auto-Search Fallback in Find Torrents**: When a plugin-scoped search (e.g., default `yts`) returns 0 filtered matches, users must manually notice and tap the `"All plugins"` pill to retry.

This spec defines all three enhancements within Pandora's existing architecture: vanilla ES modules, Basecoat CSS 1.5.2 tokens, TypeScript on Bun 1.3.0, zero new dependencies, strict allowlisted backend proxies, and the existing five-tab bottom navigation.

## Requirements

### Requirement 1

**User Story:** As a Pandora user managing limited storage on a Homedroid phone, I want to delete individual torrents (with an option to delete files), pause or resume all torrents, and toggle speed limits (Turtle Mode), so that I can control disk space, battery, and bandwidth from Pandora.

#### Acceptance Criteria

1. WHEN a user chooses **Delete** on a torrent in the torrent detail sheet THEN the system SHALL require explicit confirmation with an unchecked-by-default `"Also delete downloaded files"` toggle before issuing `POST /api/qbt/torrents/:hash/delete`.
2. WHEN a torrent deletion succeeds THEN the system SHALL remove the torrent from the UI list immediately, close the detail sheet, and show a success toast.
3. WHEN the user activates **Pause All** or **Resume All** on `/torrents` THEN the system SHALL call `POST /api/qbt/torrents/all/:action` (`pause` or `resume`) and refresh the torrent list.
4. WHEN the user toggles **Alt Speed / Turtle Mode** on `/torrents` THEN the system SHALL call `POST /api/qbt/transfer/speed-mode` (reading current mode from `GET /api/qbt/torrents` `transfer.altSpeedEnabled`), update the visible state, and show a toast.
5. IF a delete, bulk action, or speed-mode request fails THEN the system SHALL preserve the prior UI state and display a readable error toast.

### Requirement 2

**User Story:** As a Pandora user, I want to tap a torrent card to inspect its metadata and toggle individual file download priorities, so that I can skip sample files or pick specific episodes inside a season pack.

#### Acceptance Criteria

1. WHEN a user taps a torrent card on `/torrents` (outside its 44×44 pause/resume button) THEN the system SHALL open a bottom sheet showing tracker/status, ratio, downloaded/total bytes, save path, ETA, and copyable magnet URI.
2. WHEN the torrent detail sheet opens THEN the system SHALL fetch the torrent's files list via `GET /api/qbt/torrents/:hash/files` and display each file's name, size, progress, and download toggle.
3. WHEN a user toggles a file between `"download"` (priority `1`) and `"skip"` (priority `0`) THEN the system SHALL call `POST /api/qbt/torrents/:hash/file-priority` with validated integer indices and priority (`0` or `1`).
4. IF file priority update fails THEN the system SHALL restore the prior toggle state and show a readable error toast.
5. WHEN a user taps **Copy magnet** AND `magnetUri` is available THEN the system SHALL copy it to the clipboard (with safe fallback toast if clipboard permission is unavailable).

### Requirement 3

**User Story:** As a Pandora user, I want to add a torrent directly by pasting a magnet link or `.torrent` URL, so that I do not have to switch to qBittorrent's Web UI.

#### Acceptance Criteria

1. WHEN a user taps **Add** on `/torrents` THEN the system SHALL open a bottom sheet containing a URL/magnet input (`>= 16 px`) with paste-friendly attributes and an optional Save path / Category label.
2. WHEN the user submits a valid `magnet:?` URI OR `http://`/`https://` URL THEN the backend `POST /api/qbt/add` SHALL forward it to qBittorrent's `torrents/add` endpoint and return `{ ok: true }`.
3. IF the submitted URL is empty, malformed, exceeds length limits, or uses any scheme other than `magnet:`, `http:`, or `https:` THEN the system SHALL reject it with HTTP `400` and leave qBittorrent unchanged.
4. WHEN a direct add succeeds THEN the system SHALL close the sheet, show a success toast, and refresh `/torrents`.

### Requirement 4

**User Story:** As a Pandora user searching torrents on a phone, I want quality and size filter pills plus sorting inside the Find Torrents sheet, so that I can quickly pick a suitably sized `1080p` or `720p` release.

#### Acceptance Criteria

1. WHEN torrent search results are displayed THEN the system SHALL parse release metadata (resolution `2160p`/`4K`, `1080p`, `720p`, other; codec `HEVC`/`x265`, `x264`, other) from each filename without mutating the raw filename.
2. WHEN a user selects a quality pill (`All`, `4K`, `1080p`, `720p`), a max-size pill (`Any size`, `≤ 2 GB`, `≤ 5 GB`, `≤ 10 GB`), or a sort mode (`Seeders`, `Size`) THEN the system SHALL filter and sort the visible results instantaneously on the client with zero extra network calls.
3. WHEN active client filters hide all returned rows (while raw matched rows > 0) THEN the system SHALL show a concise empty-filter state with a one-tap **Reset filters** button.
4. WHEN a new search runs THEN the sheet SHALL preserve the user's selected sort mode and cleanly re-apply filters to the new result set.

### Requirement 5

**User Story:** As a Pandora user, I want smart fallback when a plugin-scoped torrent search finds zero matches, so that I do not get stuck staring at an empty result list when another plugin has the title.

#### Acceptance Criteria

1. WHEN a search scoped to a single plugin (e.g., `yts`) finishes with `results.length === 0` AND was not aborted or errored THEN the Find Torrents sheet SHALL offer a prominent one-tap **"Search all plugins"** action that switches the active pill to `"all"` and re-runs the search.
2. WHEN the user enables the optional **"Auto-search all if empty"** toggle (persisted per device in `localStorage`) AND a single-plugin search completes with `0` filtered matches THEN the system SHALL automatically trigger **at most one** fallback search with `plugin: "all"` and display a subtle status notice indicating `"No matches on <plugin> — showing all plugins"`.
3. WHEN a search is already running on `"all"` OR a fallback attempt has already executed for the current query submission THEN the system SHALL NOT trigger another automatic fallback (zero retry loops).
4. WHEN the user manually switches plugin pills or edits the query and submits THEN the fallback guard SHALL reset cleanly for that new search.

### Requirement 6

**User Story:** As a Pandora user exploring a movie or TV detail page, I want to watch a trailer, open external IMDb/TMDB links, and browse `"More Like This"` recommendations, so that discovery feels rich and self-contained.

#### Acceptance Criteria

1. WHEN a movie or TV detail payload contains YouTube videos in `details.videos` THEN the system SHALL select the best candidate (`Official Trailer` > `Trailer` > `Teaser` > first YouTube video) and render a **Watch Trailer** button opening a bottom sheet or safe external link without loading third-party scripts until tapped.
2. WHEN `details.externalIds.imdbId` matches `^tt\d+$` (or the TMDB `id` is valid) THEN the detail page SHALL render accessible external links to IMDb and TMDB (`rel="noopener noreferrer" target="_blank"`).
3. WHEN `GET /api/tmdb/:mediaType/:id/recommendations` is called with valid `mediaType` (`movie` or `tv`) and positive integer `id` THEN the backend SHALL proxy TMDB's allowlisted recommendations endpoint with 5-minute TTL caching and normalized card shape.
4. WHEN recommendations are available on a detail page THEN the system SHALL render a horizontal scroll-snap **"More Like This"** poster carousel whose cards navigate to their detail pages.
5. IF recommendations fail to load or return empty THEN the rest of the detail page SHALL remain completely functional and hide the empty section gracefully.

### Requirement 7

**User Story:** As a Pandora user, I want to browse TV episodes for a selected season to search torrents for a specific episode (`Show S01E03`), and tap any cast member to view their filmography, so that TV watching and cast discovery feel like a native media app.

#### Acceptance Criteria

1. WHEN `GET /api/tmdb/tv/:id/season/:seasonNumber` is called with valid non-negative integer `seasonNumber` and positive integer `id` THEN the backend SHALL proxy TMDB's allowlisted season endpoint (5-minute TTL cache) and return normalized episodes (`episodeNumber`, `name`, `overview`, `airDate`, `runtime`, `stillPath`).
2. WHEN a user selects a season on a TV detail page THEN the system SHALL load and display that season's episode list (expandable/scrollable rows with episode badge, air date, runtime, and `"Find"` button).
3. WHEN a user taps an episode's **Find** action THEN the Torrent sheet SHALL open prefilled with `Title S01E03` (zero-padded season and episode) and pass the matching metadata so ranking boosts that episode.
4. WHEN `GET /api/tmdb/person/:id` is called with a valid positive integer `id` THEN the backend SHALL proxy TMDB's allowlisted person endpoint (`append_to_response=combined_credits`, 5-minute TTL cache) and return normalized profile + combined movie/TV credits sorted by popularity/date.
5. WHEN a user taps a cast avatar/card on a detail page THEN the router SHALL navigate to `/person/:id` showing the person's photo, bio, known-for department, and clickable movie/TV poster grid filtered by `All` / `Movies` / `TV`.

### Requirement 8

**User Story:** As a maintainer, I want all new routes, UI controls, PWA precache rules, and security boundaries verified and documented without breaking existing constraints.

#### Acceptance Criteria

1. ALL new qBittorrent and TMDB routes SHALL enforce strict parameter/scheme validation, return JSON error shapes (`400`/`404`/`405`/`502`/`503`), keep credentials server-side, and never interpolate external input into shell commands.
2. ALL new frontend modules under `public/js/` SHALL be listed in `public/sw.js` `APP_SHELL`, and `VERSION` SHALL be bumped beyond `pandora-v12`; `/api/qbt/*` remains network-only.
3. THE SYSTEM SHALL retain the existing five-tab bottom bar (no 6th tab), ≥ 44×44 px touch targets, ≥ 16 px inputs, visible focus, `prefers-reduced-motion` safety, and zero new runtime dependencies.
4. WHEN `bun test`, `bun run typecheck`, JS syntax checks, and `bun run build` run THEN all new correctness properties (`CP43`–`CP51`), regression tests, and existing tests SHALL pass.
5. WHEN browser verification runs in real Chrome across 390×844, 360×800, 430×932, 768, and 1280 px THEN delete confirmation, detail sheet/file toggle, direct magnet add, Pause/Resume All, Turtle Mode, quality/size filters, smart plugin fallback, trailer/links/recommendations, TV episode search (`S01E03`), and `/person/:id` SHALL work with zero console errors.
6. WHEN the feature ships THEN `README.md`, `AGENTS.md`, and `docs/PLAN.md` SHALL be updated with the new routes, modules, and service-worker cache version.

### Requirement 9

**User Story:** As a Pandora user, I want to see "Where to Watch" streaming, rent, and buy availability on movie and TV detail pages, so that I do not download something I already have on a subscription service.

#### Acceptance Criteria

1. WHEN `GET /api/tmdb/:mediaType/:id/watch-providers` is called with valid `mediaType` (`movie` or `tv`), positive integer `id`, and optional 2-letter uppercase ISO `region` query param (defaulting to the saved `watchRegion` preference or `"US"`) THEN the backend SHALL proxy TMDB's allowlisted watch-providers endpoint with 1-hour TTL caching and return normalized `flatrate`, `rent`, and `buy` lists plus TMDB attribution link.
2. WHEN the user sets a preferred **Watch region** (2-letter ISO 3166-1 code) in Settings THEN the system SHALL persist it outside the checkout in `settings.json` and pass it when querying watch providers and Discover provider filters.
3. WHEN watch-provider results exist for the selected region THEN the detail page SHALL render compact provider chips grouped by Stream / Rent / Buy with safe attribution link (`rel="noopener noreferrer" target="_blank"`).
4. IF watch-provider lookup fails or has no entries for the region THEN the detail page SHALL hide the section gracefully without blocking the rest of the page.

### Requirement 10

**User Story:** As a Pandora user viewing a movie that belongs to a franchise, I want to open its TMDB Collection page to see every sequel in order, so that I can track and find missing entries from one screen.

#### Acceptance Criteria

1. WHEN a movie detail payload from TMDB includes `belongs_to_collection` THEN `normalizeDetails` SHALL expose `collection: { id, name, posterPath, backdropPath }`, and the movie detail page SHALL render a clickable franchise link to `/collection/:id`.
2. WHEN `GET /api/tmdb/collection/:id` is called with a valid positive integer `id` THEN the backend SHALL proxy TMDB's allowlisted collection endpoint with 5-minute TTL caching and return normalized collection metadata plus `parts` sorted by release date ascending (undated entries last).
3. WHEN a user opens `/collection/:id` THEN the system SHALL render the collection banner, overview, and ordered poster list showing Watchlist status badges and quick navigation to each movie detail page (keeping the five-tab bottom bar unchanged).
4. IF an invalid collection ID or unsupported method is supplied THEN the backend SHALL return HTTP `400` or `405` with the standard JSON error shape.

### Requirement 11

**User Story:** As a Pandora user browsing Movies or TV, I want power filters inside the Discover bottom sheet (runtime, original language, exclude genres, and watch provider), so that I can narrow results to exactly what fits my mood and available time.

#### Acceptance Criteria

1. THE backend Discover allowlist (`MOVIE_DISCOVER_PARAMS`, `TV_DISCOVER_PARAMS`) and `buildDiscoverQuery` SHALL support `with_runtime.lte` (positive integer minutes, 15–600), `with_original_language` (2-letter lowercase ISO 639-1 code), `without_genres` (comma-separated positive integer IDs), `with_watch_providers` (comma-separated positive integer IDs), and `watch_region` (2-letter uppercase ISO 3166-1 code).
2. WHEN a genre ID appears in both `with_genres` and `without_genres` THEN the client query builder SHALL remove it from `without_genres` so the two sets stay disjoint.
3. WHEN a user opens the Discover bottom sheet THEN the UI SHALL expose accessible controls for **Max runtime** (`Any`, `≤ 90 min`, `≤ 120 min`, `≤ 150 min`), **Original language**, **Exclude genres** (multi-select chips), and **Streaming provider** (filtered to the configured region).
4. WHEN invalid Discover filter values are passed to `/api/tmdb/:type/discover` THEN the backend SHALL reject them with HTTP `400` and never forward unallowlisted query parameters to TMDB.

### Requirement 12

**User Story:** As a Pandora user deciding what to watch, I want a one-tap "Surprise Me" random picker on Browse and Watchlist pages, so that I can break decision paralysis in seconds.

#### Acceptance Criteria

1. WHEN a user activates **Surprise Me** on a Browse page (using the currently loaded items) or on `/watchlist` (using the currently filtered items) THEN the system SHALL pick a random title and present a compact quick-pick sheet showing poster, title, year, rating, **Open**, and **Pick another**.
2. WHEN the candidate pool has 2 or more titles AND the user taps **Pick another** THEN the picker SHALL avoid immediately repeating the previously shown title.
3. WHEN the candidate pool is empty THEN the **Surprise Me** control SHALL be disabled or display a concise empty-pool toast without throwing errors.

### Requirement 13

**User Story:** As a Pandora user tracking upcoming releases for saved titles, I want a compact Release Calendar showing upcoming movie releases and next TV episode air dates for my Watchlist, so that I know when new things drop without checking each title manually.

#### Acceptance Criteria

1. WHEN a user opens `/calendar` (reachable from the Watchlist header action without adding a sixth bottom tab) THEN the system SHALL read the user's saved Watchlist, fetch current TMDB release/next-air-date details (using cached backend endpoints), and render upcoming entries chronologically starting from today.
2. WHEN a saved movie has a release date on or after today OR a saved TV show has a `nextEpisodeToAir` air date on or after today THEN it SHALL appear under its date group with media type badge, title, episode label (for TV), and link to its detail page.
3. WHEN the Watchlist is empty OR no saved titles have upcoming dates THEN `/calendar` SHALL display a clear empty state linking to Watchlist and Movies/TV.
4. IF one or more TMDB detail lookups fail while building the calendar THEN the system SHALL render all successful upcoming entries and show a non-destructive notice summarizing how many titles could not be checked.
5. WHEN new modules for Requirements 9–13 are added under `public/js/` THEN `public/sw.js` `APP_SHELL` SHALL precache every one of them with `VERSION` bumped beyond `pandora-v12`, and all interactive targets SHALL remain ≥ 44×44 px with ≥ 16 px inputs and `prefers-reduced-motion` support.
