# Requirements Document

## Introduction

Pandora HomeDroid browses movies and TV shows from TMDB and sends torrents to qBittorrent, but it has no way to save a title for later. This feature adds a single personal **Watchlist**: any movie or TV show can be bookmarked from its detail page, saved titles are managed from a dedicated `/watchlist` page, and the list survives Homedroid redeploys because it is stored outside the repository checkout.

## Requirements

### Requirement 1

**User Story:** As a Pandora user, I want to bookmark a movie or TV show from its detail page, so that I can find it again later.

#### Acceptance Criteria

1. WHEN a user opens a movie or TV detail page AND the title is not in the watchlist THEN the system SHALL display an unsaved bookmark toggle labelled to add the title to the watchlist.
2. WHEN a user opens a movie or TV detail page AND the title is in the watchlist THEN the system SHALL display a saved bookmark toggle labelled to remove the title from the watchlist.
3. WHEN a user activates an unsaved bookmark toggle THEN the system SHALL add the title to the watchlist and show the toggle as saved.
4. WHEN a user activates a saved bookmark toggle THEN the system SHALL remove the title from the watchlist and show the toggle as unsaved.
5. WHILE a bookmark request is pending THEN the system SHALL prevent duplicate requests from the same toggle and expose a busy state.
6. IF a bookmark request fails THEN the system SHALL restore the previous toggle state, display a readable error, and not leave a false saved state.
7. IF the bookmark status cannot be loaded THEN the system SHALL NOT display the toggle as saved.

### Requirement 2

**User Story:** As a Pandora user, I want to view and filter my saved titles, so that I can choose what to watch next.

#### Acceptance Criteria

1. WHEN a user opens `/watchlist` THEN the system SHALL list saved entries newest first with title, poster, year, and rating when available.
2. WHEN a user selects the All, Movies, or TV filter THEN the system SHALL show only entries matching the selected filter and SHALL mark the selected filter.
3. WHEN a user selects a saved entry THEN the system SHALL open its movie or TV detail page.
4. WHEN a user removes an entry from `/watchlist` THEN the system SHALL remove it from the list and persist the removal.
5. WHEN the watchlist has no entries THEN the system SHALL show an empty state linking to Movies and TV.
6. IF loading the watchlist fails THEN the system SHALL show a readable error with a Retry action.
7. WHEN a saved tile shows a remove control THEN the system SHALL render it as a sibling of the poster link with a minimum 44×44 px target.

### Requirement 3

**User Story:** As a Pandora user, I want my watchlist to survive redeploys and restarts, so that I do not lose saved titles.

#### Acceptance Criteria

1. WHEN a watchlist entry is saved THEN the system SHALL write `watchlist.json` under `$PANDORA_DATA_DIR` when set, otherwise under `~/.config/pandora-homedroid/`, and never inside the repository checkout.
2. WHEN the system writes `watchlist.json` THEN it SHALL use an atomic temp-file rename, create the directory with mode `0700`, and set the file mode `0600`.
3. WHEN `watchlist.json` is missing or malformed THEN loading the watchlist SHALL return an empty list without crashing.
4. WHEN the same `(mediaType, id)` is saved more than once THEN the watchlist SHALL contain one entry and preserve its original `addedAt`.
5. WHEN an existing entry is saved again with changed metadata THEN the system SHALL update its snapshot fields and keep its original `addedAt`.
6. WHEN the watchlist is listed THEN entries SHALL be sorted by `addedAt` descending with a deterministic tie-breaker.

### Requirement 4

**User Story:** As the Pandora frontend, I want a small validated watchlist API, so that bookmarks and the watchlist page share one source of truth.

#### Acceptance Criteria

1. WHEN `GET /api/watchlist` is called THEN the system SHALL return HTTP 200 with `{ items }` sorted newest first.
2. WHEN `GET /api/watchlist/:mediaType/:id` is called THEN the system SHALL return HTTP 200 with `{ saved, item? }`.
3. WHEN `PUT /api/watchlist/:mediaType/:id` is called with a valid snapshot THEN the system SHALL upsert the entry and return HTTP 200 with `{ item, created }`.
4. WHEN `DELETE /api/watchlist/:mediaType/:id` is called THEN the system SHALL remove the entry if present and return HTTP 200 with `{ removed }`, treating an absent entry as success with `removed: false`.
5. IF `mediaType` is not `movie` or `tv`, `id` is not a positive integer, or the PUT body is invalid THEN the system SHALL return HTTP 400 with `{ error: { code, message } }` and leave storage unchanged.
6. IF an unsupported method is used THEN the system SHALL return HTTP 405 with the existing JSON error shape.
7. WHEN a request body is not valid JSON THEN the system SHALL return HTTP 400 and leave storage unchanged.
8. THE SYSTEM SHALL reject titles that are blank or longer than 300 characters, poster paths longer than 500 characters or containing control characters, years outside 1800–2200, and ratings outside 0–10.
9. WHEN a valid PUT body includes `addedAt` or unknown fields THEN the system SHALL ignore them and assign `addedAt` on the server.

### Requirement 5

**User Story:** As a Pandora user, I want to reach my watchlist from the app quickly and keep the native-style mobile experience, so that saving titles feels like part of the existing app.

#### Acceptance Criteria

1. WHEN a user is on Movies, TV, or Search THEN the app header SHALL show an accessible Watchlist action that navigates to `/watchlist`.
2. WHEN `/watchlist` is opened THEN the router SHALL render the Watchlist page with the title "Watchlist".
3. THE SYSTEM SHALL keep the existing five-tab bottom navigation and SHALL NOT add a sixth tab.
4. WHEN the service worker handles `/api/watchlist*` THEN it SHALL treat the route as network-only and never cache it.
5. WHEN the service worker installs THEN `APP_SHELL` SHALL include every new watchlist JS module and `VERSION` SHALL be bumped.
6. THE SYSTEM SHALL provide 44×44 px minimum targets, visible focus, accessible names on watchlist controls, and reduced-motion-safe interactions.

### Requirement 6

**User Story:** As a maintainer, I want the watchlist behavior verified and documented, so that it ships without regressions and the repository stays coherent.

#### Acceptance Criteria

1. WHEN `bun test` and `bun run typecheck` run THEN all watchlist property tests, regression tests, and existing tests SHALL pass.
2. WHEN browser verification runs at 390×844, 360×800, 430×932, 768, and 1280 px THEN adding/removing movie and TV entries, filtering, persistence across reload and server restart, and failure rollback SHALL work with zero console errors.
3. WHEN static verification runs THEN JavaScript syntax checks and `bun run build` SHALL pass.
4. WHEN the feature ships THEN `README.md`, `AGENTS.md`, and `docs/PLAN.md` SHALL describe the watchlist route, API, storage file, and deployment behavior.
