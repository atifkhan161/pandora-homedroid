# Design Document

## Overview

This design extends Pandora HomeDroid's existing person/cast baseline (`GET /api/tmdb/person/:id`, `/person/:id`, clickable detail-page cast cards, and `filterPersonCredits` in `public/js/discovery.js`) to deliver:

- **Allowlisted person search** via `GET /api/tmdb/search?type=person&query=<text>&page=<n>` (TMDB `GET /3/search/person`, `include_adult=false`, 5-minute TTL cache).
- **Cast tab in `/search`** with 3-way segmented control (`Movies` / `TV Shows` / `Cast`), URL sync (`?q=&type=person`), recent search persistence for `type: "person"`, and portrait person cards with infinite scroll.
- **Complete filmographies on `/person/:id`** with zero extra TMDB requests by reading both `combined_credits.cast` and `combined_credits.crew`, adding role filtering (`Cast` / `Crew` / `All`), media filtering (`All` / `Movies` / `TV`) with live counts, sorting (`Popularity` / `Newest` / `Oldest` / `Rating`), and character/job subtitles on poster cards.
- **Full cast bottom sheet** on movie/TV detail pages whenever a title has more than 20 cast members.
- **Native mobile-first polish** with an inline Lucide `user` icon, `>= 44×44 px` touch targets, unchanged five-tab bottom bar, and `pandora-v15` service worker precaching.

The implementation keeps the repository stack strictly intact: TypeScript on Bun 1.3.0 backend, vanilla ES module JavaScript in `public/js/`, Basecoat CSS 1.5.2 tokens, and zero new runtime dependencies.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["PWA Frontend (vanilla ES modules)"]
    S["/search (Movies | TV Shows | Cast)"]
    D["/movie/:id, /tv/:id (Cast strip + View all sheet)"]
    P["/person/:id (Bio + Role/Media/Sort + All Credits)"]
    C["public/js/cast.js (pure helpers)"]
    U["public/js/ux.js (URL sync)"]
    A["public/js/api.js"]
  end

  subgraph Server["Bun Backend (allowlisted proxy)"]
    R["server/routes/tmdb.ts"]
    T["server/lib/tmdb.ts"]
    K["TtlCache (5 min lists/details)"]
  end

  TMDB["api.themoviedb.org/3"]

  S --> C
  S --> U
  S --> A
  D --> A
  P --> C
  P --> A
  A -->|"GET /api/tmdb/search?type=person&..."| R
  A -->|"GET /api/tmdb/person/:id"| R
  R --> T
  T --> K
  T -->|"GET /3/search/person?include_adult=false"| TMDB
  T -->|"GET /3/person/:id?append_to_response=combined_credits"| TMDB
```

```mermaid
sequenceDiagram
  participant User
  participant Search as /search (Cast tab)
  participant API as /api/tmdb/search
  participant TMDB as TMDB v3
  participant Person as /person/:id

  User->>Search: Select "Cast", enter "Nolan"
  Search->>API: GET /api/tmdb/search?type=person&query=Nolan&page=1
  API->>TMDB: GET /3/search/person?query=Nolan&page=1&include_adult=false
  TMDB-->>API: { page, total_pages, total_results, results[] }
  API-->>Search: Normalized TmdbPersonSearchResponse (5-min cached)
  Search-->>User: Portrait cards (avatar, name, dept, known for)
  User->>Search: Tap person card
  Search->>Person: Navigate /person/:id
  Person->>API: GET /api/tmdb/person/:id
  API->>TMDB: GET /3/person/:id?append_to_response=combined_credits
  TMDB-->>API: Person + cast[] + crew[]
  API-->>Person: Normalized TmdbPerson (cast credits + crewCredits)
  Person-->>User: Full filmography (role filter, media counts, sort, subtitles)
```

### Architectural Boundaries

- **`MediaType` vs `SearchType`**: `MediaType` stays strictly `"movie" | "tv"` across `listPath`, `detailPath`, `genresPath`, `recommendations`, `watchProviders`, and watchlist routes. Only `searchPath`, `TmdbClient.search`, and `GET /api/tmdb/search` widen to `SearchType = MediaType | "person"`.
- **Single upstream call per person**: `/3/person/{id}?append_to_response=combined_credits` already returns both `cast` and `crew` arrays in one response, avoiding extra network trips from the Homedroid phone server.
- **Pure-helper separation**: DOM-free cast/person logic lives in `public/js/cast.js` (keeping `filterPersonCredits` exported from `public/js/discovery.js` for backward compatibility with existing tests).
- **No framework or build changes**: `public/js/cast.js` is served directly as an ES module and added to `public/sw.js` `APP_SHELL` under `VERSION = "pandora-v15"`.

## Components and Interfaces

### Backend: `server/lib/tmdb.ts` & `server/routes/tmdb.ts`

- **`SearchType`**: `export type SearchType = MediaType | "person";`
- **`isSearchType(value: unknown): value is SearchType`**
- **`searchPath(type: SearchType, query: string, page?: string | number): UpstreamRequest`**
  - Validates `type` via `isSearchType`, `query` (trimmed, 1..200 chars), and `page` via `normalizePage` (1..500).
  - For `type === "person"`, returns `{ path: "/3/search/person", params: { query, page, include_adult: "false" } }`.
  - For `movie` / `tv`, keeps `{ path: "/3/search/${type}", params: { query, page } }` unchanged.
- **`normalizePersonSearchItem(raw: unknown): TmdbPersonSearchItem | null`**
  - Drops items without a positive safe integer `id`.
  - Normalizes `known_for` entries (keeping only `media_type === "movie" | "tv"` with positive integer `id`).
- **`normalizePersonSearchResponse(raw: unknown): TmdbPersonSearchResponse`**
  - Normalizes `{ page, total_pages, total_results, results }` using existing `reportedPage`, `nonNegativeInt`, and `TMDB_MAX_PAGE` helpers.
- **`TmdbClient.search` overloads**:
  - `search(type: MediaType, query: string, page?: string | number): Promise<TmdbListResponse>`
  - `search(type: "person", query: string, page?: string | number): Promise<TmdbPersonSearchResponse>`
  - `search(type: SearchType, query: string, page?: string | number): Promise<TmdbListResponse | TmdbPersonSearchResponse>`
- **`normalizePerson(raw: unknown): TmdbPerson`** (extended in place):
  - Keeps all existing fields (`id`, `name`, `biography`, `knownForDepartment`, `birthday`, `placeOfBirth`, `profilePath`, `credits`).
  - Adds `deathday: string | null`, `popularity: number`, and `crewCredits: TmdbPersonCrewCredit[]`.
  - Adds `releaseDate: string | null` and `episodeCount: number | null` on both cast and crew credit items.
  - Deduplicates `cast` by `${mediaType}:${id}` and `crew` by `${mediaType}:${id}` (merging unique trimmed `jobs` and `departments`, sorted alphabetically).
  - Sorts both arrays by `popularity` desc → `year` desc (undated last) → `title` asc.
- **`server/routes/tmdb.ts` `searchRoute`**:
  - Keeps `assertAllowedQuery(url, ["type", "query", "page"])`.
  - Validates `type` with `isSearchType(type)`; rejects anything else with `ValidationError('type must be "movie", "tv", or "person"')` (`400`).

### Pure Frontend Helpers: `public/js/cast.js` (new) & `public/js/ux.js` (updated)

`public/js/cast.js`:
- `SEARCH_TYPES = Object.freeze(["movie", "tv", "person"])`
- `PERSON_SORT_OPTIONS = Object.freeze([{ value: "popularity", label: "Popularity" }, { value: "newest", label: "Newest" }, { value: "oldest", label: "Oldest" }, { value: "rating", label: "Rating" }])`
- `parseSearchType(raw)` → `"movie" | "tv" | "person"` (unknown → `"movie"`)
- `searchPlaceholderFor(type)` → `"Search movies"` / `"Search TV shows"` / `"Search cast & crew"`
- `defaultPersonRoleFilter(person)` → `"cast" | "crew"` (returns `"crew"` when `credits` empty and `crewCredits` non-empty, or when `knownForDepartment` is non-empty and not `"Acting"` and `crewCredits` non-empty; else `"cast"`)
- `selectRoleCredits(person, roleKey = "cast")` → unified non-mutating array of credits tagged with `roleKind` (`"cast"` | `"crew"`). When `roleKey === "all"`, merges cast and crew entries keeping distinct `(mediaType, id, roleKind)` OR combining into one card per `(mediaType, id)` with combined subtitle (decision: merge by `${mediaType}:${id}` when `roleKey === "all"` so a movie never duplicates in the grid, showing e.g. `"Actor · Director"` as subtitle, keeping `cast` data first).
- `countPersonCredits(credits)` → `{ all, movie, tv }`
- `filterAndSortPersonCredits(credits, { mediaFilter = "all", sortBy = "popularity" } = {})` → new filtered & sorted array (never mutates input; undated entries always placed last on `newest` and `oldest`; tie-break by `popularity` desc then `title` asc).
- `formatPersonKnownFor(knownFor, maxTitles = 3)` → concise string such as `"Inception, Interstellar, Tenet"` (empty string when none).
- `formatCreditRole(credit)` → concise subtitle string such as `"Walter White · 62 eps"`, `"Director, Writer"`, or `""`.

`public/js/ux.js`:
- Update `parseSearchParams(search)` to accept `rawType === "tv" || rawType === "person"` when `q` is non-empty (else `"movie"`).
- Update `serializeSearchParams({ q, type })` to preserve `"tv"` and `"person"` (else `"movie"`).

### UI Modules

- **`public/js/icons.js`**: Add inline Lucide `user` SVG path (`<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>`).
- **`public/js/components/poster-card.js`**: Add optional `subtitle` option to `createPosterCard(item, { mediaType, eager, onSelect, viewTransition, subtitle })`. When `subtitle` is a non-empty string, render `<p class="poster-card__subtitle">` (single-line clamped) inside `.poster-card__body`. Existing callers are unaffected.
- **`public/js/list.js`**: Add optional `renderItem(item, { mediaType, eager })` option to `createInfiniteList`. Defaults to `(item, opts) => createPosterCard(item, opts)`. Toggle a class hook (`list.grid.className`) via optional `gridClassName` (or update container class in `search.js` cleanly) so person results use a single-column portrait row list on phones (2 columns at `>= 768 px`) while Movies/TV keep `.poster-grid`.
- **`public/js/pages/search.js`**:
  - Segmented options: `Movies` (`movie`), `TV Shows` (`tv`), `Cast` (`person`).
  - Dynamic input `placeholder` and `aria-label` via `searchPlaceholderFor(currentType)`.
  - `normalizeEntry`, `searchKey`, `parseSearchKey`, and `segmented.onChange` accept `"movie" | "tv" | "person"` via `parseSearchType`.
  - Recent chip `title` reflects `"Movie"`, `"TV show"`, or `"Cast & crew"` (with optional tiny suffix/icon marker for clarity).
  - Person search card (`createPersonResultCard(item, { eager })`): `<a class="person-result-card" href="/person/:id">` with 56×56 rounded-square or circular portrait (`w200`, `user` icon fallback), name, `knownForDepartment`, and `formatPersonKnownFor(item.knownFor)` summary, chevron-right affordance, `>= 68 px` min-height (`>= 44×44 px`).
  - Empty state text mentions `Movies, TV Shows, and Cast`.
- **`public/js/pages/person.js`**:
  - Portrait fallback uses `iconElement("user", { size: 28 })`.
  - Header meta shows `knownForDepartment`, `Born …` (and `Died …` when `deathday` present), `placeOfBirth`.
  - Role segmented control (`Cast` / `Crew` / `All`) rendered only when both `credits.length > 0` and `crewCredits.length > 0`, initialized with `defaultPersonRoleFilter(person)`.
  - Media segmented control (`All (N)` / `Movies (N)` / `TV (N)`) with live counts from `countPersonCredits`.
  - Sort control (`<select>` ≥ 16 px font-size, ≥ 44 px height, or compact chip row): `Popularity`, `Newest`, `Oldest`, `Rating`.
  - Filmography poster cards pass `subtitle: formatCreditRole(entry)` to `createPosterCard`.
  - Dynamic heading shows `Filmography (${visible.length})` (or `Filmography (${counts.all})` when unfiltered).
- **`public/js/pages/detail-page.js`**:
  - `castAvatar` uses `iconElement("user", { size: 24 })` on missing/broken `profilePath`.
  - Clickable cast anchors set `aria-label` to `character ? "${name} as ${character}" : name`.
  - Cast heading row shows `"View all (${castList.length})"` button when `castList.length > 20`.
  - Tapping `"View all"` opens a `createBottomSheet({ title: "Cast (${castList.length})", snapPoints: ["half", "full"] })` rendering every cast member in billing order as clickable `<a class="cast-sheet-row" href="/person/:id">` rows (closing sheet on click).
- **`public/css/app.css`**: Mobile-first styles for `.person-result-list`, `.person-result-card`, `.person-controls`, `.person-sort`, `.poster-card__subtitle`, `.detail-section-header`, `.cast-sheet-list`, `.cast-sheet-row`, ensuring `>= 44×44 px` touch targets, `>= 16 px` `<select>`/`<input>`, single-line/2-line clamps, and zero overflow at `360 px` (`768 px`+ enhancement).
- **`public/sw.js`**: Add `"/js/cast.js"` to `APP_SHELL` and bump `VERSION` to `"pandora-v15"`.

## Data Models

### `TmdbPersonKnownFor` (new)
```ts
export interface TmdbPersonKnownFor {
  id: number;
  mediaType: MediaType;
  title: string;
  year: number | null;
  posterPath: string | null;
  rating: number | null;
}
```

### `TmdbPersonSearchItem` & `TmdbPersonSearchResponse` (new)
```ts
export interface TmdbPersonSearchItem {
  id: number;
  name: string;
  profilePath: string | null;
  knownForDepartment: string;
  popularity: number;
  knownFor: TmdbPersonKnownFor[];
}

export interface TmdbPersonSearchResponse {
  page: number;
  totalPages: number;
  totalResults: number;
  results: TmdbPersonSearchItem[];
}
```

### `TmdbPersonCredit`, `TmdbPersonCrewCredit`, `TmdbPerson` (extended)
```ts
export interface TmdbPersonCredit {
  mediaType: MediaType;
  id: number;
  title: string;
  posterPath: string | null;
  year: number | null;
  releaseDate: string | null;
  rating: number;
  popularity: number;
  character: string;
  episodeCount: number | null;
}

export interface TmdbPersonCrewCredit {
  mediaType: MediaType;
  id: number;
  title: string;
  posterPath: string | null;
  year: number | null;
  releaseDate: string | null;
  rating: number;
  popularity: number;
  jobs: string[];
  departments: string[];
  episodeCount: number | null;
}

export interface TmdbPerson {
  id: number;
  name: string;
  biography: string;
  knownForDepartment: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  profilePath: string | null;
  popularity: number;
  credits: TmdbPersonCredit[];
  crewCredits: TmdbPersonCrewCredit[];
}
```

### Recent Searches (`localStorage["pandora-recent-searches"]`)
```ts
// Array (max 8) of:
{ query: string; type: "movie" | "tv" | "person" }
```

## Error Handling

- **Validation (`400`)**: Invalid `type` on `/api/tmdb/search`, empty/overlong `query`, non-integer/non-positive `page`, duplicate/disallowed query parameters, or non-numeric person `id` all return `{ error: { code: "validation_error", message } }` with HTTP `400`.
- **Media-only guards unchanged**: Passing `type=person` or `person` path segment to `/api/tmdb/movies/*`, `/api/tmdb/tv/*`, `/api/tmdb/genres/*`, or `/api/watchlist/*` continues to return HTTP `400`.
- **TMDB upstream errors**: `fetchTmdbJson` handles `401` (`tmdb_auth_failed`, no retry), JSON `403` (`tmdb_auth_failed`, no retry), HTML CDN `403` (`tmdb_error`, retried), `404` (`tmdb_not_found`, no retry), `429` (`Retry-After` honored/capped, retried), `5xx`, timeouts, and malformed JSON.
- **Malformed upstream fields**: `normalizePersonSearchResponse` and `normalizePerson` safely drop invalid credit/result entries and substitute `""`, `null`, `0`, or `[]` without throwing.
- **Broken avatar images**: All person avatars (`search`, `person`, `detail-page`, cast bottom sheet) replace broken `<img>` elements with the inline Lucide `user` SVG icon once via `{ once: true }` error handler.
- **Abort / navigation races**: Person search and `/person/:id` fetches pass the router `AbortSignal`; `AbortError` / `TimeoutError` are ignored silently on route change.
- **LocalStorage unavailability**: Private-mode storage failures in `search.js` keep recent searches in memory without crashing.

## Testing Strategy

All tests use `bun test` with `fast-check` property-based tests and stubbed `fetch` (zero live TMDB credentials). New properties start at **`CP58`** (continuing after `CP57` in `.kiro/specs/torrents-discovery-controls/design.md`).

| CP | Property | Shape | Requirements | Test File |
|---|---|---|---|---|
| CP58 | `searchPath` accepts `"movie"`, `"tv"`, `"person"`, sets `include_adult=false` for person, caps `page` at `500`, rejects invalid types/queries with `ValidationError`, and leaves `MediaType` strictly `"movie" \| "tv"` | Invariant + contract | 1.1, 1.2, 1.3 | `tests/property/cast-support.test.ts`, `tests/property/tmdb.test.ts` |
| CP59 | `normalizePersonSearchResponse` drops items without positive integer `id`, normalizes `knownFor` keeping only valid `movie`/`tv` items, clamps page/counts, and never throws on malformed payloads | Invariant | 1.4 | `tests/property/cast-support.test.ts` |
| CP60 | `GET /api/tmdb/search?type=person` validates allowlisted query params, reuses 5-min TTL cache per credential+query+page, rejects extra/duplicate params with `400`, and maps TMDB errors via `fetchTmdbJson` | Contract + cache | 1.1, 1.2, 1.5, 1.6 | `tests/property/cast-support.test.ts` |
| CP61 | `normalizePerson` reads both `combined_credits.cast` and `combined_credits.crew` without caps, deduplicates cast by `${mediaType}:${id}`, deduplicates crew merging sorted unique `jobs`/`departments`, sorts deterministically, keeps existing fields + adds `deathday`/`popularity`/`crewCredits`/`releaseDate`/`episodeCount`, and never throws on malformed inputs | Invariant | 4.1, 4.2, 4.3, 4.4, 4.5 | `tests/property/cast-support.test.ts` |
| CP62 | `parseSearchParams` / `serializeSearchParams` round-trip for `"movie"`, `"tv"`, and `"person"`; unknown types fall back to `"movie"`; empty `q` serializes to `""`; `parseSearchType` matches | Round-trip + invariant | 2.3 | `tests/property/cast-support.test.ts`, `tests/property/native-ux.test.ts` |
| CP63 | `parseRecentSearches` / `serializeRecentSearches` / `addRecentSearch` preserve `"person"` entries, dedupe case-insensitively per `(type, query)`, keep identical queries across types separate, cap at `8`, and reject invalid types / malformed JSON | Round-trip + idempotence | 2.4, 2.5 | `tests/property/cast-support.test.ts` |
| CP64 | `selectRoleCredits`, `countPersonCredits`, `defaultPersonRoleFilter`, and `filterAndSortPersonCredits` satisfy `all === movie + tv`, non-mutation, deterministic `popularity`/`newest`/`oldest`/`rating` sorting with undated entries last, and deduplication when `roleKey === "all"` | Invariant + oracle | 5.2, 5.3, 5.4 | `tests/property/cast-support.test.ts` |
| CP65 | `formatPersonKnownFor` and `formatCreditRole` produce safe truncated summaries and readable character/episode/job labels without throwing on missing or null fields | Invariant | 3.2, 5.5 | `tests/property/cast-support.test.ts` |
| CP66 | `public/js/icons.js` exports `user`; `public/sw.js` `APP_SHELL` includes `/js/cast.js` and every `public/js/**/*.js` module with `VERSION >= pandora-v15`; `/api/tmdb/*` remains network-first; `/api/qbt/*` and `/api/watchlist*` remain network-only; `/person/:id` matches digit IDs only; five-tab bar unchanged | Invariant | 7.1, 7.2, 7.3 | `tests/property/pwa.test.ts`, `tests/property/frontend.test.ts` |

### TDD & Verification Approach

1. Write red property tests for each task before editing production files; confirm failure is for missing behavior.
2. Implement minimal code to turn tests green without weakening existing assertions.
3. Run `bun test`, `bun run typecheck`, `bun build --no-bundle` syntax check on all `public/js/**/*.js`, and `bun run build`.
4. Verify in Chrome via `ego-browser` against stub TMDB data at `360×800`, `390×844`, `430×932`, `768`, and `1280` viewports (zero console errors, no horizontal overflow, touch targets `>= 44×44 px`, inputs `>= 16 px`).
