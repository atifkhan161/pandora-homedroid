# Requirements Document

## Introduction

This spec defines end-to-end **cast and crew support** for **Pandora HomeDroid** using the existing TMDB v3 API proxy. Pandora already has an initial `/api/tmdb/person/:id` endpoint, a basic `/person/:id` page, and clickable cast cards on movie and TV detail pages (from `.kiro/specs/torrents-discovery-controls/`). This spec extends that baseline without duplicating it by adding:

1. **Cast / people search** on the backend (`GET /api/tmdb/search?type=person`, proxying TMDB `GET /3/search/person`) and a **Cast** tab in `/search` with URL sync, recent searches, and portrait result cards.
2. **Complete filmographies** on `/person/:id`, listing **all** cast movies and TV shows (no cap) alongside crew credits (from the same `append_to_response=combined_credits` request), with role filters, media filters, accurate counts, sorting, and character/job labels.
3. **Full cast access** from movie and TV detail pages via a bottom sheet when a title has more than 20 cast members.
4. **Native mobile-first UX and PWA compliance** (five-tab bottom bar unchanged, `>= 44×44 px` touch targets, `>= 16 px` inputs, inline Lucide `user` icon, `pandora-v15` service worker precache).

All TMDB calls remain behind the allowlisted Bun backend proxy using the existing `TMDB_API_KEY` / Read Access Token credential. Zero new runtime dependencies are introduced.

## Requirements

### Requirement 1: Backend Cast & People Search API

**User Story:** As a Pandora user, I want the server to search TMDB for actors, directors, and other cast/crew members through the existing allowlisted proxy, so that I can find any person without exposing TMDB credentials to the browser.

#### Acceptance Criteria

1.1 WHEN a client sends `GET /api/tmdb/search?type=person&query=<text>&page=<n>` THEN the server SHALL proxy `GET /3/search/person` on TMDB with `query`, `page` (default `1`, capped at `500`), and `include_adult=false`.
1.2 WHEN `type` is `"person"` THEN `searchPath` and the search route SHALL reuse the existing strict query validation (`type`, `query`, `page` only; no duplicate keys; non-empty trimmed `query` capped at 200 characters) and reject invalid requests with HTTP `400` and a JSON error body.
1.3 WHEN `server/lib/tmdb.ts` introduces `SearchType = MediaType | "person"` THEN `MediaType` SHALL remain strictly `"movie" | "tv"` so `/api/tmdb/movies/*`, `/api/tmdb/tv/*`, `/api/tmdb/genres/*`, and `/api/watchlist/*` continue to reject `"person"` with HTTP `400`.
1.4 WHEN TMDB returns a `/3/search/person` payload THEN the server SHALL normalize it into `{ page, totalPages, totalResults, results }` where each result has `{ id, name, profilePath, knownForDepartment, popularity, knownFor }`, excluding items without a positive integer `id` and normalizing each `knownFor` entry to `{ id, mediaType, title, year, posterPath, rating }` (ignoring unknown `media_type` values).
1.5 WHEN a person search request succeeds THEN the server SHALL cache the normalized response in the existing in-memory TTL cache for `TMDB_LIST_TTL_MS` (5 minutes), keyed by credential fingerprint, path, and sorted query params.
1.6 WHEN TMDB returns `401`, JSON `403`, `404`, `429`, `5xx`, HTML CDN `403`, or malformed JSON THEN the server SHALL reuse `fetchTmdbJson` retry and error mapping without retrying credential or `404` errors and without leaking secrets.

### Requirement 2: Search Page Cast Tab, URL Sync & Recent Searches

**User Story:** As a Pandora user, I want a Cast option on the Search page alongside Movies and TV Shows that remembers my choice in the URL and in recent searches, so that searching for people feels seamless and consistent.

#### Acceptance Criteria

2.1 WHEN the user visits `/search` THEN the segmented control SHALL display three options — `Movies` (`movie`), `TV Shows` (`tv`), and `Cast` (`person`) — sized to fit cleanly at `360 px` portrait width without horizontal overflow and with `>= 44×44 px` touch targets.
2.2 WHEN the user selects the `Cast` segment THEN the search input placeholder and `aria-label` SHALL update to `"Search cast & crew"` (and back to `"Search movies"` / `"Search TV shows"` on the other segments).
2.3 WHEN `parseSearchParams` parses `?q=<text>&type=person` THEN it SHALL return `{ q: "<text>", type: "person" }`; WHEN `q` is non-empty and `type` is `"person"`, `serializeSearchParams` SHALL return `?q=<text>&type=person`; WHEN `q` is empty, `serializeSearchParams` SHALL return `""`; and unknown `type` values SHALL fall back to `"movie"`.
2.4 WHEN the user submits a search under `Cast` THEN the app SHALL save `{ query, type: "person" }` in `localStorage` (`pandora-recent-searches`), deduplicating case-insensitively per `(type, query)` so identical text can exist separately for `movie`, `tv`, and `person`, capped at `MAX_RECENT_SEARCHES` (`8`).
2.5 WHEN `parseRecentSearches` reads stored entries THEN it SHALL preserve valid `"movie"`, `"tv"`, and `"person"` entries, ignore unknown types or empty queries, and never throw on malformed JSON.
2.6 WHEN the user taps a recent search chip saved with `type: "person"` THEN the search page SHALL switch the segmented control to `Cast`, populate the input, update the URL to `?q=<text>&type=person`, and execute the person search.

### Requirement 3: Person Search Results & Infinite Scroll

**User Story:** As a Pandora user, I want person search results to show each person's portrait, department, and notable movies or TV shows with infinite scrolling, so that I can quickly pick the right person and view their full filmography.

#### Acceptance Criteria

3.1 WHEN `createInfiniteList` is used for search THEN it SHALL accept an optional `renderItem(item, { mediaType, eager })` callback while continuing to default to `createPosterCard` for Movies and TV lists.
3.2 WHEN `/search` executes a `person` search THEN each result SHALL render as an accessible anchor (`<a href="/person/:id">`) displaying a portrait avatar (with an inline Lucide `user` icon fallback on missing or broken `profile_path`), the person's `name`, their `knownForDepartment` (when non-empty), and a concise `knownFor` title summary formatted by `formatPersonKnownFor`.
3.3 WHEN the user scrolls near the bottom of person search results THEN infinite scroll SHALL fetch subsequent pages up to `min(totalPages, 500)` and display the existing loading skeleton and end-of-list state.
3.4 WHEN a person search returns zero results THEN the page SHALL display an empty state referencing the query and suggesting checking spelling or switching between Movies, TV Shows, and Cast.
3.5 WHEN the user taps any person search result card THEN the app SHALL trigger subtle haptic feedback (respecting reduced motion) and navigate to `/person/:id` using the client router.

### Requirement 4: Complete Cast & Crew Filmography Data

**User Story:** As a Pandora user, I want clicking a person to load all of their movie and TV show credits — both acting roles and crew roles — without making extra TMDB requests, so that their filmography is complete and fast on the Homedroid server.

#### Acceptance Criteria

4.1 WHEN `normalizePerson` processes a TMDB `/3/person/{id}?append_to_response=combined_credits` payload THEN it SHALL make no additional upstream requests and SHALL preserve all existing fields (`id`, `name`, `biography`, `knownForDepartment`, `birthday`, `placeOfBirth`, `profilePath`, `credits`) while adding `deathday: string | null`, `popularity: number`, and `crewCredits: TmdbPersonCrewCredit[]`.
4.2 WHEN `normalizePerson` parses `combined_credits.cast` THEN it SHALL include every valid `movie` and `tv` entry (no count cap), deduplicated by `${mediaType}:${id}`, including `character`, `releaseDate`, and `episodeCount` (when provided as a non-negative integer for TV), ignoring entries with unknown `media_type` or non-positive `id`.
4.3 WHEN `normalizePerson` parses `combined_credits.crew` THEN it SHALL include every valid `movie` and `tv` entry (no count cap), deduplicated by `${mediaType}:${id}` while merging unique trimmed `jobs` and `departments` sorted alphabetically, including `releaseDate` and `episodeCount` (when provided).
4.4 WHEN `normalizePerson` returns `credits` and `crewCredits` THEN both arrays SHALL be sorted deterministically by `popularity` descending, then `year` descending (undated entries last), then `title` ascending.
4.5 WHEN a TMDB person payload has missing, null, or malformed `combined_credits`, `cast`, `crew`, dates, ratings, or popularity values THEN `normalizePerson` SHALL fall back safely to empty arrays / `null` / `0` without throwing.

### Requirement 5: Enhanced `/person/:id` Filmography Page

**User Story:** As a Pandora user, I want the person page to show all of that person's movies and TV shows with clear counts, role/media filters, sorting, and character or job labels, so that I can explore their entire body of work easily on my phone.

#### Acceptance Criteria

5.1 WHEN `/person/:id` renders THEN the header SHALL show the person's portrait (with inline Lucide `user` icon fallback), name, `knownForDepartment`, birth date (and death date if present), place of birth, and expandable biography (`> 220` chars) with an accessible `aria-expanded` toggle.
5.2 WHEN a person has both cast and crew credits THEN `/person/:id` SHALL render a role filter (`Cast` / `Crew` / `All`) defaulting via `defaultPersonRoleFilter(person)` (`"crew"` when `credits` is empty and `crewCredits` is non-empty, or when `knownForDepartment` is non-empty and not `"Acting"` and `crewCredits` is non-empty; otherwise `"cast"`). WHEN a person has only one role kind, the role filter SHALL be omitted cleanly.
5.3 WHEN `/person/:id` renders the media filter (`All` / `Movies` / `TV`) THEN each label SHALL display the accurate live count computed by `countPersonCredits` for the currently selected role filter (and `all === movie + tv`).
5.4 WHEN `/person/:id` renders the sort control THEN the user SHALL be able to sort visible credits by `Popularity` (default), `Newest`, `Oldest`, or `Rating`, with undated entries always placed last for `Newest` and `Oldest`, and without mutating the source arrays.
5.5 WHEN `/person/:id` renders a movie or TV credit card THEN `createPosterCard` SHALL accept an optional `subtitle` string so acting credits display their character name (and optional TV episode count, e.g. `"Walter White · 62 eps"`) and crew credits display their merged job label (e.g. `"Director, Writer"`), formatted safely by `formatCreditRole`.
5.6 WHEN a selected filter combination has zero credits THEN `/person/:id` SHALL render an empty state prompting the user to switch media or role filters; AND when the fetch fails, it SHALL render an error state with a `Try again` button.

### Requirement 6: Movie & TV Detail Page Full Cast Access

**User Story:** As a Pandora user viewing a movie or TV show, I want to browse the entire cast list — not just the first 20 billed actors — and tap any actor to see all their movies and TV shows.

#### Acceptance Criteria

6.1 WHEN a movie or TV detail page renders its horizontal cast strip THEN it SHALL keep the strip compact (up to 20 cards), use the inline Lucide `user` icon as the avatar fallback, and give every clickable cast anchor (`<a href="/person/:id">`) an accessible `aria-label` combining name and character when present.
6.2 WHEN a movie or TV detail page has more than 20 valid cast members THEN it SHALL display a `"View all (N)"` button (`>= 44×44 px` touch target) beside the Cast heading.
6.3 WHEN the user taps `"View all (N)"` THEN a draggable bottom sheet (`createBottomSheet`) SHALL open listing every valid cast member in billing order, each linking to `/person/:id` (closing the sheet on link click and navigating via the client router).
6.4 WHEN a movie or TV detail page has 20 or fewer valid cast members THEN the `"View all"` button SHALL NOT be rendered.

### Requirement 7: Mobile-First Accessibility, Icons, PWA Precache & Verification

**User Story:** As a Pandora maintainer deploying to Homedroid, I want all new cast modules, icons, styles, and tests to uphold the repository's native-app UX, PWA precaching, and zero-dependency rules.

#### Acceptance Criteria

7.1 WHEN the app renders person avatar placeholders or empty states for people THEN it SHALL use an inline Lucide `user` SVG icon added to `public/js/icons.js` (zero external icon fonts or CDNs).
7.2 WHEN new pure cast helpers are placed in `public/js/cast.js` THEN `public/sw.js` `APP_SHELL` SHALL include `/js/cast.js` (alongside every existing `public/js/**/*.js` module), and `VERSION` SHALL be bumped to `"pandora-v15"` (greater than `pandora-v14`).
7.3 WHEN layout and navigation are updated THEN the five-tab bottom bar SHALL remain unchanged, all new interactive controls SHALL meet `>= 44×44 px` touch targets, all inputs SHALL remain `>= 16 px`, and `prefers-reduced-motion` SHALL be respected.
7.4 WHEN `bun test`, `bun run typecheck`, `bun build --no-bundle` syntax checks for every `public/js/**/*.js`, and `bun run build` run THEN all new correctness properties (`CP58`–`CP66`) and all existing tests SHALL pass with zero regressions.
7.5 WHEN the app is exercised in Chrome (`ego-browser`) against stub TMDB data at `360×800`, `390×844`, `430×932`, `768`, and `1280` viewports THEN `/search` Cast tab, person result navigation, `/person/:id` role/media/sort controls, and the detail page full-cast sheet SHALL produce zero console errors and no horizontal overflow.
