# Design — Pandora HomeDroid

Technical design and correctness properties for the requirements in [`requirements.md`](./requirements.md). Full scope, API contracts, and research sources live in [`PLAN.md`](./PLAN.md) and [`RESEARCH.md`](./RESEARCH.md).

---

## 1. Architecture

```
Browser (PWA, vanilla JS ES modules, Basecoat CSS/JS)
  public/index.html + public/js/*  ── same-origin /api/* ──▶  Bun server (TypeScript)
                                                              server/index.ts + server/app.ts
                                                              routes/{tmdb,qbt,settings}.ts
                                                              lib/{tmdb,qbt,settings,match,cache,errors,http}.ts
                                                                 │                    │
                                                                 ▼                    ▼
                                                        api.themoviedb.org     qBittorrent WebUI API v2
                                                                              (default 127.0.0.1:8081)
```

- **Frontend:** no framework, no bundler. `public/` is served as-is; `bun run build` only vendors Basecoat assets into `public/vendor/basecoat/`.
- **Backend:** Bun 1.3.0-compatible APIs (`Bun.serve`, `Bun.file`, `fetch`), zero runtime dependencies beyond vendored Basecoat assets.
- **Persistence:** settings JSON outside the checkout (`$PANDORA_DATA_DIR` or `~/.config/pandora-homedroid/settings.json`, mode `0600`), env fallback.
- **Deployment:** Homedroid Git deployment, Bun runtime detected via `bun.lock`, port `8790`, `.homedroid/pipeline.json` runs `bun test`.

## 2. Components and interfaces

### 2.1 Server modules

| Module | Responsibility | Key exports |
|---|---|---|
| `server/app.ts` | Request handler: API dispatch, static serving, SPA fallback, path safety | `handleRequest(req, opts)`, `resolveStaticPath(publicDir, pathname)`, `resolveServerConfig(env)` |
| `server/index.ts` | `Bun.serve` entry, binds `HOST`/`PORT`, logs address | — |
| `server/lib/settings.ts` | Load/save settings, env fallback, masking, path resolution | `settingsPath(env)`, `loadSettings()`, `saveSettings(patch)`, `maskedView()`, `resolveField()` |
| `server/lib/tmdb.ts` | Allowlisted TMDB client, auth, bounded transient retry, normalization, TTL cache | `tmdbAuth(credential)`, `fetchTmdbJson(req, credential, opts)`, `listPath(type, filter, params)`, `normalizeCard(raw, type)`, `TmdbClient`, `TmdbRetryOptions` |
| `server/lib/match.ts` | Pure title filter/rank | `normalizeName(s)`, `tokenize(s)`, `filterAndRank(results, {title, year, season})` |
| `server/lib/qbt.ts` | qBittorrent client: auth, search lifecycle, download, torrents, plugins | `QbtClient`, `guardBaseUrl(url)`, `resolvePluginName(result, plugins)`; `QbtClient.search(pattern, {plugin?})` validates `plugin` against the fetched enabled list (R11.3); `QbtPlugin` carries `fullName` for pill labels |
| `server/lib/cache.ts` | In-memory TTL cache | `TtlCache` |
| `server/lib/errors.ts` | Typed errors → JSON error responses | `AppError`, `toErrorResponse(err)` |
| `server/routes/*.ts` | Route handlers per domain | `handleTmdb`, `handleQbt`, `handleSettings` |

### 2.2 HTTP API

| Route | Method | Purpose |
|---|---|---|
| `/api/health` | GET | `{ok:true}` |
| `/api/settings` | GET / PUT | Masked view / save (empty secret keeps, clear flags remove) |
| `/api/settings/test` | POST | Live TMDB or qBittorrent diagnostics |
| `/api/tmdb/movies/:filter`, `/api/tmdb/tv/:filter` | GET | Normalized list page |
| `/api/tmdb/search` | GET | `?type=movie\|tv&query=&page=` |
| `/api/tmdb/movie/:id`, `/api/tmdb/tv/:id` | GET | Details + credits + external ids + videos |
| `/api/tmdb/genres/:type` | GET | Genre list |
| `/api/qbt/search` | POST | `{query, matchTitle, year?, season?, plugin?}` → filtered/ranked results; `plugin` must match an enabled plugin, absent means all enabled plugins (R11.3) |
| `/api/qbt/download` | POST | `{fileUrl, pluginName?}` → add to qBittorrent |
| `/api/qbt/torrents` | GET | Normalized torrent list + transfer info |
| `/api/qbt/torrents/:hash/:action` | POST | `pause` / `resume` |
| `/api/qbt/plugins` | GET | Installed search plugins |
| `/api/qbt/plugins/install` | POST | Install plugin from URL |

Error shape: `{ "error": { "code": string, "message": string } }` with appropriate HTTP status (400 validation, 401/403 auth, 404 not found, 409 search slots full, 502 upstream, 503 not configured/unreachable).

### 2.3 Frontend modules

| Module | Responsibility |
|---|---|
| `public/js/app.js` | Boot: router mount, shell, SW registration, offline/install prompts |
| `public/js/router.js` | History router, route params, per-route mount/cleanup, scroll restore, transition direction |
| `public/js/api.js` | `fetch` wrappers with unified error shape |
| `public/js/list.js` | Infinite-scroll controller (IntersectionObserver sentinel, dedupe, cap, cache) |
| `public/js/detail.js` | Pure detail/query/season/error-mapping helpers |
| `public/js/format.js` | Bytes, runtime, dates, image URLs, prefill builder |
| `public/js/components/*` | `tab-bar`, `app-header`, `bottom-sheet`, `segmented`, `chip-scroller`, `poster-card`, `poster-grid`, `transitions`, `haptics`, `toast`, `skeleton`, `empty-state`, `app-shell`, `torrent-sheet` |
| `public/js/pages/*` | `browse`, `movies`, `tv`, `search`, `detail-page`, `movie-detail`, `tv-detail`, `torrents`, `settings` |
| `public/js/pages/torrents.js` / `settings.js` | Pure helpers exported for tests: `TORRENT_FILTERS`, `TORRENT_TABS`, `TORRENT_PAGE_SECTIONS`, `sectionsForTab`, `classifyTorrentState`, `filterTorrents`, speed/progress/ETA formatters; `SETTINGS_FIELDS`, `validateQbtUrl`, `buildSettingsPayload`, `planTestSequence`, `sourceLabel` |
| `public/sw.js` | Versioned precache (all app-shell modules), runtime caching policies, offline fallback |
| `scripts/build.ts` | Vendor Basecoat assets |
| `scripts/gen-icons.ts` | Generate PWA icons |

### 2.4 Data models

- **Settings file:** `{ tmdbCredential?, qbtUrl?, qbtApiKey?, qbtUsername?, qbtPassword? }` (plain JSON, 0600).
- **Settings view:** `{ fields: { name: { configured, source: "saved"|"env"|"none", hint? } }, defaults }` — no raw secrets.
- **TMDB card:** `{ id, title, posterPath, backdropPath, year, rating, overview }`.
- **Search result row:** `{ fileName, sizeBytes, seeders, leechers, siteUrl, descrLink, fileUrl, pluginName, score }`.
- **Torrent row:** `{ hash, name, state, progress, size, seeds, peers, dlspeed, upspeed, eta }`.

## 3. Error handling

- Upstream calls use an 8 s timeout (`AbortSignal.timeout`).
- TMDB requests retry transient failures (network errors, timeouts, HTTP 5xx, HTTP 429, non-JSON/HTML CloudFront 403 blocks, malformed 2xx JSON) up to 2 times with equal-jitter exponential backoff (base 300 ms, cap 2 s; `Retry-After` honored and capped). Auth failures (HTTP 401 and TMDB JSON error bodies on 403), 404 and other 4xx are never retried. A transient HTML 403 maps to `tmdb_error` (HTTP 502), never `tmdb_auth_failed`/`tmdb_not_configured`. Both the TMDB proxy and `POST /api/settings/test` use the same `fetchTmdbJson` helper.
- Typed errors: `TmdbNotConfiguredError`, `TmdbError`, `QbtNotConfiguredError`, `QbtAuthError`, `QbtUnreachableError`, `QbtSearchError` (with `code: "search_slots_full" | "no_plugins"`), `ValidationError`.
- Search cleanup (`stop` + `delete`) runs in `finally` on success, timeout, and error.
- Frontend maps error codes to actionable messages and links (`/settings`, `/torrents`).

## 4. Testing strategy

- **Property tests first** in `tests/property/` using `fast-check` (`fc.assert(fc.property(...))`), one test named per correctness property below, tied to its requirement IDs.
- **Example tests** for concrete business cases and every bug found during implementation.
- **Stubbed `fetch`** for all upstream calls — no live credentials in tests.
- **Static checks:** `bun test`, `bun run typecheck`, JS syntax check for `public/js/**/*.js`, `bun run build` asset check; `tests/property/pwa.test.ts` asserts `public/sw.js` `APP_SHELL` covers every `public/js/**/*.js` module and shell asset.
- **Browser verification:** real Chrome with device emulation, mobile first (390×844 primary, 360×800, 430×932), then 768/1280; zero console errors; target-size and input-font measurements; reduced-motion, offline and View Transitions fallback checks. The final pass ran real Chrome 159 over CDP because the Interceptor CLI was not installed in the environment.

## 5. Correctness properties

Each property is a universal statement checked by a property test in `tests/property/`.

| ID | Property | Shape | Requirements | Test file |
|---|---|---|---|---|
| CP1 | For any request path, `resolveStaticPath(publicDir, path)` never resolves outside `publicDir`; traversal/null-byte paths are rejected | Invariant | R1.6 | `server.test.ts` |
| CP2 | For any env object, `resolveServerConfig(env)` returns `127.0.0.1:8787` unless valid `HOST`/`PORT` values are set, which it honors | Invariant | R1.2 | `server.test.ts` |
| CP3 | `GET /api/health` always returns 200 `{ok:true}`; any unknown `/api/*` path always returns JSON 404 | Invariant | R1.3, R1.7 | `server.test.ts` |
| CP4 | `/` and any extension-less non-API GET path always serve `index.html` as HTML | Invariant | R1.4, R1.5 | `server.test.ts` |
| CP5 | For any settings state, the serialized `GET /api/settings` response never contains a raw secret value | Invariant | R2.3 | `settings.test.ts` |
| CP6 | For any combination of saved/env values, resolution is `saved → env → none` and the reported source matches the value used | Invariant | R2.2 | `settings.test.ts` |
| CP7 | Saving with an empty secret preserves the prior secret; saving with a clear flag removes it; saving the same data twice is idempotent | Invariant + idempotence | R2.4 | `settings.test.ts` |
| CP8 | The settings path always resolves outside the repo checkout and saved files have mode `0600` | Invariant | R2.1 | `settings.test.ts` |
| CP9 | For any credential, `eyJ…` produces a Bearer header with no `api_key` param; any other credential produces `api_key` with no Authorization header | Invariant | R3.1 | `tmdb.test.ts` |
| CP10 | Only allowlisted filters and Discover params can reach an upstream TMDB URL; unknown filters/types/params are rejected | Invariant | R3.2, R3.3 | `tmdb.test.ts` |
| CP11 | Normalized cards always have the full card shape; a cached request performs no second upstream fetch | Invariant | R3.4, R3.5 | `tmdb.test.ts` |
| CP12 | Cookie auth captures whatever cookie name the server returns and retries exactly once after a 403 | Invariant | R4.1 | `qbt.test.ts` |
| CP13 | For any search outcome (success, timeout, upstream error), `stop` and `delete` are both called | Invariant | R4.2 | `qbt.test.ts` |
| CP14 | For any result set, every returned row contains all significant title tokens (exact/prefix), rows are sorted by score then seeders/leechers, at most 50 rows are returned, and `normalizeName` is idempotent | Invariant + idempotence | R4.3 | `match.test.ts` |
| CP15 | Download uses `search/downloadTorrent` when `pluginName` is known and falls back to `torrents/add` when it is missing or the first call fails | Invariant | R4.4 | `qbt.test.ts` |
| CP16 | For any URL string, `guardBaseUrl` accepts only `http(s)` URLs and returns a URL with no credentials | Invariant | R2.6, R4.6 | `qbt.test.ts` |
| CP17 | For any string, `escapeHtml` escapes `< > & " '` and contains no raw markup characters | Invariant | R5.4 | `frontend.test.ts` |
| CP18 | For any path, the route matcher maps every declared route to its page and unknown paths to not-found | Invariant | R5.4 | `frontend.test.ts` |
| CP19 | For any title/year/season, the prefill builder produces `Title Year` for movies and `Title S01` for TV | Invariant | R7.2, R7.3 | `detail.test.ts` |
| CP20 | For any sequence of pages, the list reducer dedupes by id, stops at `totalPages`/500, and resets on filter change | Stateful model | R6.1–R6.3 | `browse.test.ts` |
| CP21 | For any torrent state, the filter mapping partitions states correctly and formatting helpers are deterministic | Invariant | R8.1 | `pages.test.ts` |
| CP22 | For any settings form input, the payload builder omits empty secrets, includes clear flags, and validates URLs | Invariant | R8.2 | `pages.test.ts` |
| CP23 | For any form state, a Test button saves first exactly when the built payload is valid and non-empty, and never saves or tests when validation fails | Invariant | R8.3 | `pages.test.ts` |
| CP24 | For any tab key, the visible sections are a non-empty subset of the page sections, unknown keys fall back to the Torrents tab, and the two tabs partition all sections | Invariant | R8.1 | `pages.test.ts` |
| CP25 | For any plugin selection, the search client sends `plugins=<name>` only when the name is in the live enabled list (else a validation error and no job started), sends `plugins=enabled` when no plugin is given, and always stops and deletes the job | Invariant | R11.3 | `qbt.test.ts` |
| CP26 | For any plugin list, the pill builder emits "all" plus every enabled plugin (sorted by label) with exactly one selection, selects `yts` only when present and enabled, and never selects a missing or disabled plugin | Invariant | R11.1, R11.2 | `pages.test.ts` |
| CP33 | For any sequence of transient TMDB failures within the retry budget (network, timeout, 5xx, 429, HTML 403, invalid body), the client retries with bounded backoff and succeeds if a later attempt succeeds, otherwise throws a non-credential typed error after exactly `maxRetries + 1` fetches; 401, TMDB JSON 403 and 404 fetch once and map to their typed errors | Invariant | R3.7 | `tmdb.test.ts` |
