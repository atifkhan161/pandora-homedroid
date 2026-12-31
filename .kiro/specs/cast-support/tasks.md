# Implementation Plan

- [x] 1. Extend backend TMDB search and person normalization (`CP58`, `CP59`, `CP60`, `CP61`)
  - [x] 1.1 Write red property tests in `tests/property/cast-support.test.ts` (and extend `tests/property/tmdb.test.ts` if needed) for `CP58` (`searchPath` with `SearchType`, `include_adult=false`, 500-page cap, `MediaType` unchanged), `CP59` (`normalizePersonSearchResponse` invariants), `CP60` (`GET /api/tmdb/search?type=person` validation, 5-min TTL cache, error mapping), and `CP61` (`normalizePerson` cast + crew credits without caps, deduplication, sorting, new fields, malformed input safety).
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 4.1, 4.2, 4.3, 4.4, 4.5_
    - _Properties: CP58, CP59, CP60, CP61_
  - [x] 1.2 Implement `SearchType`, `isSearchType`, `searchPath` person support, `normalizePersonSearchItem`, `normalizePersonSearchResponse`, `TmdbClient.search` overloads, and extended `normalizePerson` (cast + crew, `deathday`, `popularity`, `releaseDate`, `episodeCount`, `crewCredits`) in `server/lib/tmdb.ts`.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 4.1, 4.2, 4.3, 4.4, 4.5_
    - _Properties: CP58, CP59, CP61_
  - [x] 1.3 Update `searchRoute` in `server/routes/tmdb.ts` to allow `type=person` via `isSearchType` while keeping all other TMDB and watchlist routes strictly `movie`/`tv`.
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6_
    - _Properties: CP58, CP60_

- [x] 2. Add pure cast helpers, URL sync, recent searches, and Lucide `user` icon (`CP62`, `CP63`, `CP64`, `CP65`, `CP66`)
  - [x] 2.1 Write red property tests in `tests/property/cast-support.test.ts` for `CP62` (`parseSearchParams`/`serializeSearchParams` with `"person"` and `parseSearchType`), `CP63` (`parseRecentSearches`/`serializeRecentSearches`/`addRecentSearch` with `"person"`), `CP64` (`defaultPersonRoleFilter`, `selectRoleCredits`, `countPersonCredits`, `filterAndSortPersonCredits`), and `CP65` (`formatPersonKnownFor`, `formatCreditRole`); update `tests/property/native-ux.test.ts` only if needed for `"person"` support.
    - _Requirements: 2.3, 2.4, 2.5, 3.2, 5.2, 5.3, 5.4, 5.5_
    - _Properties: CP62, CP63, CP64, CP65_
  - [x] 2.2 Create `public/js/cast.js` with `SEARCH_TYPES`, `PERSON_SORT_OPTIONS`, `parseSearchType`, `searchPlaceholderFor`, `defaultPersonRoleFilter`, `selectRoleCredits`, `countPersonCredits`, `filterAndSortPersonCredits`, `formatPersonKnownFor`, and `formatCreditRole`.
    - _Requirements: 2.2, 2.3, 3.2, 5.2, 5.3, 5.4, 5.5_
    - _Properties: CP62, CP64, CP65_
  - [x] 2.3 Update `public/js/ux.js` (`parseSearchParams`, `serializeSearchParams`) to round-trip `type="person"` alongside `"movie"` and `"tv"`, and add the inline Lucide `user` SVG icon to `public/js/icons.js`.
    - _Requirements: 2.3, 7.1_
    - _Properties: CP62, CP66_

- [x] 3. Add Cast tab and portrait result cards to `/search` (`CP62`, `CP63`, `CP65`)
  - [x] 3.1 Extend `createInfiniteList` in `public/js/list.js` with optional `renderItem` and `gridClassName` options (defaulting to `createPosterCard` and `.poster-grid` so Movies/TV lists remain unchanged).
    - _Requirements: 3.1, 3.3_
    - _Properties: CP65_
  - [x] 3.2 Update `public/js/pages/search.js` to add the `Cast` (`person`) segment, dynamic placeholder/`aria-label`, `type: "person"` recent search persistence and chip restore, portrait person result cards (`<a href="/person/:id">` with `user` icon fallback, department, `knownFor` summary, haptic click), infinite scroll, and updated empty state copy.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.1, 3.2, 3.3, 3.4, 3.5, 7.1, 7.3_
    - _Properties: CP62, CP63, CP65_

- [x] 4. Enhance `/person/:id` filmography page and detail-page full cast sheet (`CP64`, `CP65`)
  - [x] 4.1 Extend `createPosterCard` in `public/js/components/poster-card.js` with an optional single-line clamped `subtitle` option.
    - _Requirements: 5.5_
    - _Properties: CP65_
  - [x] 4.2 Update `public/js/pages/person.js` to use the Lucide `user` avatar fallback, show `deathday` when present, display role filter (`Cast`/`Crew`/`All`) when both role kinds exist (initialized via `defaultPersonRoleFilter`), show live `All (N)`/`Movies (N)`/`TV (N)` counts, add a `>= 16 px` / `>= 44 px` sort control (`Popularity`/`Newest`/`Oldest`/`Rating`), render character/job/episode subtitles via `formatCreditRole`, and handle empty/error states cleanly.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 7.1, 7.3_
    - _Properties: CP64, CP65_
  - [x] 4.3 Update `public/js/pages/detail-page.js` to use the Lucide `user` fallback in `castAvatar`, set accessible `aria-label` on clickable cast anchors, and render a `"View all (N)"` button opening a draggable bottom sheet listing every cast member in billing order when `castList.length > 20`.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 7.1, 7.3_
    - _Properties: CP66_

- [x] 5. Add mobile-first styles, bump service worker precache, and verify (`CP66`)
  - [x] 5.1 Write red assertions in `tests/property/pwa.test.ts` (and verify `tests/property/frontend.test.ts`) for `CP66`: `public/js/icons.js` exports `user`, `public/sw.js` `APP_SHELL` includes `/js/cast.js` and every `public/js/**/*.js` module, `VERSION >= pandora-v15`, API caching rules unchanged, `/person/:id` digit-only routing, and five-tab bar unchanged.
    - _Requirements: 7.1, 7.2, 7.3_
    - _Properties: CP66_
  - [x] 5.2 Add mobile-first CSS rules in `public/css/app.css` for `.person-result-list`, `.person-result-card`, `.person-controls`, `.person-sort`, `.poster-card__subtitle`, `.detail-section-header`, `.cast-sheet-list`, and `.cast-sheet-row`, ensuring `>= 44×44 px` targets, `>= 16 px` inputs/selects, and `360 px` zero-overflow layout (2-column person results at `>= 768 px`).
    - _Requirements: 2.1, 3.2, 5.4, 6.2, 6.3, 7.3_
    - _Properties: CP66_
  - [x] 5.3 Add `"/js/cast.js"` to `APP_SHELL` and bump `VERSION` to `"pandora-v15"` in `public/sw.js`.
    - _Requirements: 7.2_
    - _Properties: CP66_
  - [x] 5.4 Run `bun test`, `bun run typecheck`, `bun build --no-bundle` syntax checks across `public/js/**/*.js`, and `bun run build`; verify in Chrome via `ego-browser` against stub TMDB data across `360×800`, `390×844`, `430×932`, `768`, and `1280` viewports (zero console errors, no horizontal overflow, touch targets `>= 44×44 px`, inputs `>= 16 px`).
    - _Requirements: 7.4, 7.5_
    - _Properties: CP58, CP59, CP60, CP61, CP62, CP63, CP64, CP65, CP66_
