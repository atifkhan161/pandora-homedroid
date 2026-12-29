# Requirements — Pandora HomeDroid

Acceptance criteria for the app, written in EARS notation (`WHEN … THE SYSTEM SHALL …`). Each requirement ID is referenced by `design.md` correctness properties and `tasks.md` tasks.

Source of scope and verified API facts: [`PLAN.md`](./PLAN.md) and [`RESEARCH.md`](./RESEARCH.md).

---

## R1 — Scaffold, serving, deployment readiness

- **R1.1** WHEN `bun run build` is executed, THE SYSTEM SHALL copy Basecoat's CSS and JS from `node_modules/basecoat-css` into `public/vendor/basecoat/` and exit non-zero if a source file is missing.
- **R1.2** WHEN `bun run start` is executed, THE SYSTEM SHALL start a Bun HTTP server listening on `HOST` (default `127.0.0.1`) and `PORT` (default `8787`), logging the listen address.
- **R1.3** WHEN a `GET /api/health` request is received, THE SYSTEM SHALL return HTTP 200 with JSON `{ "ok": true }`.
- **R1.4** WHEN a `GET /` request is received, THE SYSTEM SHALL return `public/index.html` with an HTML content type.
- **R1.5** WHEN a `GET` request for an unknown non-API path without a file extension is received, THE SYSTEM SHALL return `public/index.html` (SPA fallback).
- **R1.6** WHEN a request path contains traversal sequences or resolves outside `public/`, THE SYSTEM SHALL NOT serve any file outside `public/` and SHALL return 400 or 404.
- **R1.7** WHEN a request for an unknown `/api/*` route is received, THE SYSTEM SHALL return HTTP 404 with a JSON error body.
- **R1.8** THE SYSTEM SHALL include `.homedroid/pipeline.json` running `bun test` before start and a committed `bun.lock` so Homedroid detects the Bun runtime.

## R2 — Settings and persistence

- **R2.1** WHEN settings are saved, THE SYSTEM SHALL write them to `$PANDORA_DATA_DIR/settings.json` or, when unset, `~/.config/pandora-homedroid/settings.json` (outside the repo checkout) with file mode `0600`.
- **R2.2** WHEN a setting has no saved value, THE SYSTEM SHALL fall back to its environment variable (`TMDB_API_KEY`, `QBT_URL`, `QBT_API_KEY`, `QBT_USERNAME`, `QBT_PASSWORD`) and report the source as `saved`, `env`, or `none`.
- **R2.3** WHEN `GET /api/settings` is called, THE SYSTEM SHALL return only masked hints (e.g. `••••abcd`) and sources, and SHALL NEVER return raw secret values.
- **R2.4** WHEN `PUT /api/settings` includes an empty secret field, THE SYSTEM SHALL keep the existing secret; WHEN an explicit clear flag is set, THE SYSTEM SHALL remove the saved value so an env value can apply again.
- **R2.5** WHEN `POST /api/settings/test` is called with `{service:"tmdb"|"qbt"}`, THE SYSTEM SHALL perform a live check and return readable diagnostics (TMDB configuration; qBittorrent version, enabled search plugins, Python/search availability hint).
- **R2.6** WHEN a qBittorrent URL is saved, THE SYSTEM SHALL accept only `http://` or `https://` URLs and strip embedded credentials.

## R3 — TMDB backend proxy

- **R3.1** WHEN the TMDB credential starts with `eyJ`, THE SYSTEM SHALL authenticate with `Authorization: Bearer <token>` and omit `api_key`; otherwise THE SYSTEM SHALL send it as the `api_key` query parameter.
- **R3.2** WHEN a movies or TV filter route is requested, THE SYSTEM SHALL map allowed filter keys to TMDB endpoints and reject unknown filters or media types.
- **R3.3** WHEN a Discover request is made, THE SYSTEM SHALL forward only allowlisted parameters (`with_genres`, `primary_release_year`, `first_air_date_year`, `vote_average.gte`, `sort_by`, `page`).
- **R3.4** WHEN TMDB returns a list or detail response, THE SYSTEM SHALL normalize it to the card shape (`id`, `title`, `posterPath`, `backdropPath`, `year`, `rating`, `overview`) plus pagination metadata.
- **R3.5** THE SYSTEM SHALL cache TMDB responses in memory (5 minutes for lists/details, 1 hour for genres) and stop pagination at `total_pages` or TMDB's 500-page cap.
- **R3.6** WHEN TMDB returns an error or credentials are missing, THE SYSTEM SHALL map it to a typed JSON error with a readable message.
- **R3.7** WHEN a TMDB request fails transiently (network error, timeout, HTTP 5xx, HTTP 429, malformed 2xx body, or a non-TMDB/HTML HTTP 403 gateway block), THE SYSTEM SHALL retry up to 2 times with bounded exponential backoff (honoring and capping `Retry-After` on 429); THE SYSTEM SHALL NOT retry HTTP 401, TMDB JSON 403 credential errors, 404, or other 4xx responses, and a transient 403 SHALL be reported as an upstream error, never as a missing or invalid credential.

## R4 — qBittorrent backend and title matcher

- **R4.1** WHEN an API key is configured, THE SYSTEM SHALL send `Authorization: Bearer qbt_…`; otherwise THE SYSTEM SHALL log in with username/password, capture the returned cookie name (`SID` or `QBT_SID_<port>`), send `Referer`/`Origin`, and re-login once on HTTP 403.
- **R4.2** WHEN a torrent search is requested, THE SYSTEM SHALL start a search (`pattern`, `plugins=enabled`, `category=all`), poll status every 500 ms up to 15 s, fetch results, and ALWAYS stop and delete the job in cleanup; HTTP 409 and no-enabled-plugins SHALL produce distinct typed errors.
- **R4.3** WHEN search results are returned, THE SYSTEM SHALL filter them by title (case/diacritics/punctuation normalized, stop-words ignored, every significant title token present as exact or prefix token), boost year/season matches, sort by score then seeders/leechers, and cap output at 50 rows.
- **R4.4** WHEN a download is requested, THE SYSTEM SHALL call `POST /api/v2/search/downloadTorrent` with `torrentUrl` and `pluginName` when the plugin is known, and fall back to `POST /api/v2/torrents/add` with `urls=` when the plugin is missing or the first call fails.
- **R4.5** THE SYSTEM SHALL expose torrent list/transfer info, pause/resume, search plugins list, and plugin install routes.
- **R4.6** THE SYSTEM SHALL reject non-`http(s)` qBittorrent base URLs and strip credentials before making requests.

## R5 — Mobile shell, native components, PWA

- **R5.1** WHEN `index.html` is served, THE SYSTEM SHALL include mobile viewport meta (`viewport-fit=cover`), `theme-color`, iOS web-app meta tags, and local Basecoat CSS/JS assets (no CDN).
- **R5.2** THE SYSTEM SHALL provide a valid web app manifest (`id`, `display: standalone`, `display_override`, theme/background `#0b0d12`, 192/512 + maskable 512 icons, Search/Torrents shortcuts, categories).
- **R5.3** THE SYSTEM SHALL provide a hand-written service worker that precaches the app shell, caches static assets and TMDB images with a capped cache, uses network-first for `/api/tmdb/*`, never caches `/api/qbt/*` or `/api/settings*`, and serves an offline fallback.
- **R5.4** THE SYSTEM SHALL route `/movies/:filter`, `/tv/:filter`, `/search`, `/movie/:id`, `/tv/:id`, `/torrents`, and `/settings` client-side with history API navigation, per-route cleanup, scroll restoration, and SPA fallback.
- **R5.5** THE SYSTEM SHALL render a mobile-first native-feel shell: 5-tab bottom bar, large-title collapsing header, safe-area padding, ≥ 44×44 px touch targets, ≥ 16 px inputs, system fonts, reduced-motion support, and View Transitions with instant fallback.
- **R5.6** THE SYSTEM SHALL provide native-feel components: bottom sheet (drag handle, snap/dismiss, focus trap), segmented control, scroll-snap chip scroller, poster card/grid, transitions, haptics, toast, and skeletons.

## R6 — Browse pages

- **R6.1** WHEN the Movies page is shown, THE SYSTEM SHALL offer Trending (Day/Week), Popular, Top Rated, Now Playing, Upcoming, and Discover (genre, year, min rating, sort) with a 2-column poster grid and infinite scroll.
- **R6.2** WHEN the TV page is shown, THE SYSTEM SHALL offer Trending (Day/Week), Popular, Top Rated, On The Air, Airing Today, and Discover (genre, first-air year, min rating, sort) with infinite scroll.
- **R6.3** WHEN the Search page is used, THE SYSTEM SHALL search movies or TV via a segmented control, debounce input, remember recent searches in localStorage, and paginate results with infinite scroll.

## R7 — Detail pages and torrent sheet

- **R7.1** WHEN a movie detail page is shown, THE SYSTEM SHALL display backdrop, poster, title/year, rating, runtime, genres, overview, cast, and a sticky "Find Torrents" CTA.
- **R7.2** WHEN a TV detail page is shown, THE SYSTEM SHALL display the same metadata plus a season selector that drives the torrent search prefill (`Title S01`).
- **R7.3** WHEN "Find Torrents" is opened, THE SYSTEM SHALL open a bottom sheet prefilled with `Title Year` (movie) or `Title S01` (TV), auto-run the search, list filtered results with per-row Download buttons and busy/sent states, and render searching, empty, partial, unconfigured, unreachable, and no-plugin states.

## R8 — Torrents and Settings pages

- **R8.1** WHEN the Torrents page is shown, THE SYSTEM SHALL display page tabs (Torrents / Plugins); the Torrents tab SHALL show download/upload speed cards, a state filter (All/Downloading/Seeding/Completed/Stopped), torrent cards with progress/state/size/seeds/speed/ETA and pause/resume buttons, poll every 3 s while visible; the Plugins tab SHALL show plugin diagnostics plus an install-plugin-by-URL helper.
- **R8.2** WHEN the Settings page is shown, THE SYSTEM SHALL provide grouped cards for TMDB credential, qBittorrent URL/API key/username+password, Test buttons with inline diagnostics, Save/Clear, source badges, masked hints only, theme override, and toasts.
- **R8.3** WHEN a Test button is pressed with unsaved form changes, THE SYSTEM SHALL save those changes first (same validation and `PUT /api/settings` as Save, with the same field errors and toasts) and SHALL run the connection test only after the save succeeds; WHEN the save fails or the form is invalid, THE SYSTEM SHALL NOT run the test.

## R9 — Desktop enhancement and verification

- **R9.1** WHEN the viewport is ≥ 768 px, THE SYSTEM SHALL show the desktop enhancement (3–5 column poster grid, optional left rail replacing the bottom bar, centered max-width content) without breaking mobile layouts.
- **R9.2** THE SYSTEM SHALL pass `bun test`, `bun run typecheck`, JS syntax checks, `bun run build`, and a real-Chrome mobile-first verification (390×844 primary, 360×800, 430×932, then 768/1280) with zero console errors, ≥ 44 px targets, ≥ 16 px inputs, reduced-motion and offline checks, and a production-style run on `PORT=8790`.

## R10 — Documentation

- **R10.1** THE SYSTEM SHALL keep `README.md`, `AGENTS.md`, `docs/PLAN.md`, and `docs/tasks.md` in sync with the shipped commands, files, and deployment settings.

## R11 — Plugin-scoped torrent search

- **R11.1** WHEN the torrent search sheet opens, THE SYSTEM SHALL load the enabled search plugins (`GET /api/qbt/plugins`) and show a single-select pill row — "All plugins" plus one pill per **enabled** plugin, labeled with the plugin's full name falling back to its short name — with **YTS selected by default when an enabled `yts` plugin is installed**, else "All plugins".
- **R11.2** WHEN a plugin pill is selected, THE SYSTEM SHALL re-run the search scoped to that single plugin (qBittorrent `search/start` `plugins=<name>`) through the existing generation/abort lifecycle, preserving the searching, empty, partial, error and sent states; WHEN "All plugins" is selected, THE SYSTEM SHALL search all enabled plugins as today.
- **R11.3** WHEN `POST /api/qbt/search` includes a `plugin` field, THE SYSTEM SHALL validate it against the live enabled-plugin list and reject unknown or disabled names with a validation error before starting any job; WHEN `plugin` is absent, THE SYSTEM SHALL send `plugins=enabled` (unchanged); the poll → stop → delete lifecycle SHALL hold in both cases.
