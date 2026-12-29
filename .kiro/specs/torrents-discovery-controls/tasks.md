# Implementation Plan

- [x] 1. Implement backend full torrent control endpoints (`CP43`, `CP44`)
  - [x] 1.1 Write red property tests in `tests/property/torrents-control.test.ts` for `CP43` and `CP44`: direct add URL/magnet validation, delete confirmation default `deleteFiles: false`, Pause/Resume All, Turtle Mode, torrent files list, file priority validation (`0`/`1`, integer IDs), and HTTP `400`/`405` error handling with stubbed `fetch`.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.2, 2.3, 3.2, 3.3, 8.1_
    - _Properties: CP43, CP44_
  - [x] 1.2 Extend `server/lib/qbt.ts` with `validateTorrentAddUrl`, `addTorrentUrl`, `deleteTorrent`, `pauseAll`, `resumeAll`, `getAltSpeedMode`, `setAltSpeedMode`, `torrentFiles`, `setFilePriority`, plus extended torrent/transfer metadata (`altSpeedEnabled`, `ratio`, `savePath`, `magnetUri`, `addedOn`, `tracker`).
    - _Requirements: 1.1, 1.3, 1.4, 2.1, 2.2, 2.3, 3.2, 3.3, 8.1_
    - _Properties: CP43, CP44_
  - [x] 1.3 Extend `server/routes/qbt.ts` with `POST /api/qbt/add`, `POST /api/qbt/torrents/all/:action`, `POST /api/qbt/transfer/speed-mode`, `GET /api/qbt/torrents/:hash/files`, `POST /api/qbt/torrents/:hash/file-priority`, and `POST /api/qbt/torrents/:hash/delete`, plus matching wrappers in `public/js/api.js`.
    - _Requirements: 1.1, 1.3, 1.4, 2.2, 2.3, 3.2, 3.3, 8.1_
    - _Properties: CP43, CP44_
  - [x] 1.4 Run `bun test tests/property/torrents-control.test.ts` and `bun run typecheck`.
    - _Requirements: 8.4_
    - _Properties: CP43, CP44_

- [x] 2. Add torrent release metadata filters, sort, and smart plugin fallback (`CP45`, `CP46`, `CP47`)
  - [x] 2.1 Write red property tests for `CP45` and `CP46` in `tests/property/torrents-control.test.ts` (quality/size parsing, filtering, sorting, single-shot smart fallback state machine with zero loops) and `CP47` in `tests/property/match.test.ts` (`episode` boost and mismatch rejection in `filterAndRank`).
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 7.3_
    - _Properties: CP45, CP46, CP47_
  - [x] 2.2 Implement `public/js/torrents-meta.js` (`parseTorrentReleaseMeta`, `filterAndSortTorrentResults`, `planSearchFallback`, `validateDirectAddUrl`) and extend `server/lib/match.ts` / `server/routes/qbt.ts` to accept optional `episode`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 7.3_
    - _Properties: CP45, CP46, CP47_
  - [x] 2.3 Integrate quality/size filter pills, sort selector, reset-filters empty state, `"Search all plugins"` button, persisted `"Auto-search all if empty"` toggle, and optional `episode` prefill into `public/js/components/torrent-sheet.js` and `public/css/app.css`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 7.3, 8.3_
    - _Properties: CP45, CP46_

- [x] 3. Build torrent detail sheet, delete confirm, direct add, bulk controls, and Turtle Mode
  - [x] 3.1 Implement `public/js/components/torrent-detail-sheet.js`: metadata rows, copy magnet button (with fallback toast), files list with download/skip priority toggle and rollback on failure, and Delete confirmation with unchecked-by-default `"Also delete downloaded files"` toggle.
    - _Requirements: 1.1, 1.2, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 8.3_
  - [x] 3.2 Update `public/js/pages/torrents.js`, `public/js/icons.js`, and `public/css/app.css`: open torrent detail sheet on card tap (outside pause/resume button), add **Add** direct magnet/URL bottom sheet, **Pause All** / **Resume All** controls, and **Alt Speed / Turtle Mode** toggle with error rollback and toasts.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 2.1, 3.1, 3.2, 3.3, 3.4, 8.3_

- [x] 4. Implement backend TMDB recommendations, season episodes, and person endpoints (`CP48`, `CP49`, `CP50`)
  - [x] 4.1 Write red property tests in `tests/property/discovery.test.ts` for `CP48`, `CP49`, and `CP50`: safe trailer selection, IMDb/TMDB links, episode/person normalization, allowlisted TMDB route validation + caching, `buildEpisodeQuery`, and `filterPersonCredits`.
    - _Requirements: 6.1, 6.2, 6.3, 7.1, 7.3, 7.4, 7.5, 8.1_
    - _Properties: CP48, CP49, CP50_
  - [x] 4.2 Extend `server/lib/tmdb.ts` and `server/routes/tmdb.ts` with `GET /api/tmdb/movie/:id/recommendations`, `GET /api/tmdb/tv/:id/recommendations`, `GET /api/tmdb/tv/:id/season/:seasonNumber`, and `GET /api/tmdb/person/:id` (5-min TTL cache, strict param validation), plus wrappers in `public/js/api.js`.
    - _Requirements: 6.3, 7.1, 7.4, 8.1_
    - _Properties: CP49_
  - [x] 4.3 Implement `public/js/discovery.js` (`pickBestTrailer`, `buildExternalLinks`, `buildEpisodeQuery`, `filterPersonCredits`).
    - _Requirements: 6.1, 6.2, 7.3, 7.5_
    - _Properties: CP48, CP50_

- [x] 5. Build trailer sheet, recommendations, TV episode picker, and `/person/:id` page (`CP51`)
  - [x] 5.1 Write red tests for `CP51` in `tests/property/frontend.test.ts` (`/person/:id` digit-only route matching) and `tests/property/pwa.test.ts` (`APP_SHELL` coverage for all new JS modules and `VERSION > 12`, `/api/qbt/*` network-only).
    - _Requirements: 7.5, 8.2, 8.3_
    - _Properties: CP51_
  - [x] 5.2 Update `public/js/pages/detail-page.js` and `public/css/app.css`: **Watch Trailer** button opening a lazy YouTube embed bottom sheet + external link, IMDb/TMDB external link chips, horizontal **"More Like This"** recommendations carousel (gracefully hidden on error/empty), clickable cast cards linking to `/person/:id`, and TV season episode list with per-episode **Find** buttons (`Title S01E03`).
    - _Requirements: 6.1, 6.2, 6.4, 6.5, 7.2, 7.3, 8.3_
    - _Properties: CP48, CP50_
  - [x] 5.3 Implement `public/js/pages/person.js` and register `/person/:id` in `public/js/router.js` and `public/js/app.js` (five bottom tabs unchanged; `All` / `Movies` / `TV` segmented credit filter; clickable poster grid).
    - _Requirements: 7.5, 8.3_
    - _Properties: CP51_
  - [x] 5.4 Update `public/sw.js` to add `/js/torrents-meta.js`, `/js/discovery.js`, `/js/components/torrent-detail-sheet.js`, and `/js/pages/person.js` to `APP_SHELL` and bump `VERSION` to `pandora-v13`.
    - _Requirements: 8.2_
    - _Properties: CP51_

- [ ] 6. Verify all checks, real-browser flows, and sync documentation
  - [ ] 6.1 Run `bun test`, `bun run typecheck`, JS syntax checks for every `public/js/**/*.js`, and `bun run build`.
    - _Requirements: 8.4_
    - _Properties: CP43, CP44, CP45, CP46, CP47, CP48, CP49, CP50, CP51_
  - [ ] 6.2 Verify in real Chrome via `ego-browser` against local stubs at 390×844, 360×800, 430×932, 768, and 1280 px: delete confirm, torrent detail sheet/file toggles/copy magnet, direct magnet add, Pause/Resume All, Turtle Mode, quality/size filter pills, smart fallback (offer + auto once), trailer sheet, IMDb/TMDB links, recommendations carousel, TV episode `S01E03` search, `/person/:id`, ≥ 44×44 targets, ≥ 16 px inputs, five-tab bar intact, reduced motion, and zero console errors.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 8.3, 8.5_
  - [ ] 6.3 Update `README.md`, `AGENTS.md`, and `docs/PLAN.md` with the new API routes, modules, `/person/:id`, and `pandora-v13` cache version, then mark tasks `[x]` only after all evidence passes.
    - _Requirements: 8.6_

- [ ] 7. Add "Where to Watch" providers, Movie Collections, and Power Discover filters (`CP52`, `CP53`, `CP54`)
  - [ ] 7.1 Write red property tests in `tests/property/smart-discovery.test.ts` for `CP52`, `CP53`, and `CP54`: watch-provider normalization/region validation/caching, collection sorting and movie `collection` metadata, and Power Discover allowlist + disjoint `with_genres`/`without_genres` filtering (extend `tests/property/tmdb.test.ts` for new Discover params).
    - _Requirements: 9.1, 9.2, 9.4, 10.1, 10.2, 10.4, 11.1, 11.2, 11.4_
    - _Properties: CP52, CP53, CP54_
  - [ ] 7.2 Extend `server/lib/settings.ts`, `server/routes/settings.ts`, `server/lib/tmdb.ts`, and `server/routes/tmdb.ts` with persisted `watchRegion` preference (default `"US"`), `GET /api/tmdb/:mediaType/:id/watch-providers`, `GET /api/tmdb/collection/:id`, movie `collection` and TV `nextEpisodeToAir` fields in `normalizeDetails`, and Power Discover allowlist params (`with_runtime.lte`, `with_original_language`, `without_genres`, `with_watch_providers`, `watch_region`); add wrappers in `public/js/api.js`.
    - _Requirements: 9.1, 9.2, 10.1, 10.2, 10.4, 11.1, 11.4_
    - _Properties: CP52, CP53, CP54_
  - [ ] 7.3 Implement `public/js/smart-discovery.js` (`normalizeWatchRegion`, `sanitizePowerDiscoverFilters`, `pickSurpriseItem`, `buildReleaseCalendar`), add **Watch region** control in `public/js/pages/settings.js`, render Stream/Rent/Buy chips + franchise link on `public/js/pages/detail-page.js`, and extend the Discover bottom sheet in `public/js/pages/browse.js` / `public/js/list.js`.
    - _Requirements: 9.2, 9.3, 9.4, 10.1, 11.1, 11.2, 11.3, 13.5_
    - _Properties: CP52, CP54_

- [ ] 8. Build `/collection/:id`, "Surprise Me" picker, and `/calendar` view (`CP55`, `CP56`, `CP57`)
  - [ ] 8.1 Write red property tests for `CP55` and `CP56` in `tests/property/smart-discovery.test.ts` (Surprise Me empty/non-repeat invariants, Release Calendar chronological filtering/partial failures) and `CP57` in `tests/property/frontend.test.ts` and `tests/property/pwa.test.ts` (`/collection/:id` and `/calendar` route matching, `APP_SHELL` precache coverage).
    - _Requirements: 10.3, 12.1, 12.2, 12.3, 13.1, 13.2, 13.3, 13.4, 13.5_
    - _Properties: CP55, CP56, CP57_
  - [ ] 8.2 Implement `public/js/pages/collection.js` and `public/js/pages/calendar.js`; register `/collection/:id` and `/calendar` in `public/js/router.js` and `public/js/app.js` (keeping the five-tab bottom bar unchanged, adding Calendar header action on `/watchlist`); add **Surprise Me** quick-pick sheet button to `public/js/pages/browse.js` and `public/js/pages/watchlist.js`.
    - _Requirements: 10.3, 12.1, 12.2, 12.3, 13.1, 13.2, 13.3, 13.4, 13.5_
    - _Properties: CP55, CP56, CP57_
  - [ ] 8.3 Update `public/sw.js` `APP_SHELL` to include `/js/smart-discovery.js`, `/js/pages/collection.js`, and `/js/pages/calendar.js`, and keep `VERSION` bumped beyond `pandora-v12`.
    - _Requirements: 13.5_
    - _Properties: CP57_

- [ ] 9. Verify Smarter Discovery & Filtering additions and sync docs
  - [ ] 9.1 Run `bun test`, `bun run typecheck`, JS syntax checks for every `public/js/**/*.js`, and `bun run build`; verify `CP52`–`CP57` and all prior suites pass.
    - _Requirements: 8.4, 13.5_
    - _Properties: CP52, CP53, CP54, CP55, CP56, CP57_
  - [ ] 9.2 Verify in real Chrome via `ego-browser` across 390×844, 360×800, 430×932, 768, and 1280 px: watch-provider chips + Settings region, `/collection/:id` franchise view, Power Discover filters, Surprise Me quick-pick sheet, `/calendar` upcoming Watchlist releases (incl. empty and partial-error states), ≥ 44×44 px targets, ≥ 16 px inputs, five-tab bar intact, and zero console errors.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 10.3, 11.1, 11.2, 11.3, 12.1, 12.2, 12.3, 13.1, 13.2, 13.3, 13.4, 13.5_
  - [ ] 9.3 Sync `README.md`, `AGENTS.md`, and `docs/PLAN.md` with the Smarter Discovery routes, modules, and cache version, then mark tasks `[x]` only after all evidence passes.
    - _Requirements: 8.6, 13.5_
