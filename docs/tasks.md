# Pandora HomeDroid — Task List

Implementation tasks derived from [`requirements.md`](./requirements.md), [`design.md`](./design.md), [`PLAN.md`](./PLAN.md) and [`RESEARCH.md`](./RESEARCH.md), executed with the **kiro-wf** workflow.

## Workflow

1. Pick the next unchecked task below and its `_Requirements` / `_Properties`.
2. Read the matching acceptance criteria in `requirements.md` and correctness properties/interfaces in `design.md`.
3. **Property tests first** in `tests/property/` with `fast-check`, each test named by its property ID (CP#) and requirement IDs.
4. Run them and confirm they fail for the missing behavior (red).
5. Implement the task in the project stack (vanilla JS + Basecoat frontend, TypeScript on Bun backend).
6. Run `bun test` (plus typecheck/lint/build where defined).
7. Mark the task `[x]` only after all checks pass.

> Status: **All 10 tasks complete.** Post-ship fixes below.

---

## Post-ship fixes

- [x] **P1. Test buttons on the Settings page save pending changes first (`tmdb_not_configured` after pasting a key)**
  - _Symptom:_ pasting a TMDB key and pressing **Test TMDB** immediately returned `tmdb_not_configured`, because the test resolved credentials from saved settings while the typed token was still unsaved.
  - _Requirements:_ R8.3; _Properties:_ CP23 (`pages.test.ts`)
  - [x] `planTestSequence` pure helper + property tests; Test buttons now save (same validation/PUT/errors as Save) before testing; invalid forms block the test.
  - [x] `public/sw.js` VERSION bumped to `pandora-v3` so installed clients refresh the precached `settings.js`.
  - [x] Added gitignored `.env` + committed `.env.example` for local secrets (Bun auto-loads it; Homedroid uses deployment env vars instead); README/PLAN/RESEARCH/AGENTS synced.

- [x] **P2. Move the search-plugin section into a Plugins tab on the Torrents page**
  - _Request:_ the plugin diagnostics + install-by-URL card moved from the bottom of the torrent list into a tab inside the Torrents page.
  - _Requirements:_ R8.1; _Properties:_ CP24 (`pages.test.ts`)
  - [x] `TORRENT_TABS` / `TORRENT_PAGE_SECTIONS` / `sectionsForTab` pure helpers + property tests; page-level Torrents/Plugins segmented tabs; sections toggle via `[hidden]`; Plugins tab refreshes plugin state on open.
  - [x] `public/sw.js` VERSION bumped to `pandora-v4` so installed clients refresh the precached `torrents.js`.

- [x] **P3. qBittorrent 5.x `stoppedDL`/`stoppedUP` showed as "Unknown" and the action button stayed "Pause"**
  - _Symptom (found in the Task 11 live pass):_ on qBittorrent 5.3.1, pausing a torrent flips its state to `stoppedDL` (4.x: `pausedDL`); the badge rendered "Unknown" and `torrentActionForState` still offered "Pause", so the UI never showed the paused state or a Resume action.
  - _Requirements:_ R8.1; _Properties:_ CP21 (`pages.test.ts`)
  - [x] `classifyTorrentState` / `torrentStateLabel` / `torrentActionForState` taught the 5.x `stopped*` vocabulary (stopped bucket, "Paused" label, Resume action); red→green CP21 test; verified live: Paused ⇄ Downloading badge cycle works on the real qBittorrent.
  - [x] First-party evidence recorded in RESEARCH.md §6 (raw states via `GET /api/qbt/torrents`: both local torrents report `stoppedDL`).

- [x] **P4. Intermittent TMDB failures surfaced as "configure TMDB API key" and only loaded after a manual retry**
  - _Symptom:_ a transient upstream failure (CloudFront HTML 403, socket reset, timeout, 5xx, 429) returned `tmdb_auth_failed` for 403 or an immediate 502 for other transients; the UI told the user to configure TMDB and a manual Retry then listed movies.
  - _Requirements:_ R3.7; _Properties:_ CP33 (`tmdb.test.ts`)
  - [x] Red first: CP33 property tests cover retry-then-success within budget, bounded backoff, `Retry-After` capping, exhaustion to non-credential typed errors, single-fetch 401/TMDB-JSON-403/404/400, and a route-level CloudFront 403 recovery; settings test covers `/api/settings/test` retry and HTML-403 classification.
  - [x] `fetchTmdbJson` shared retry helper in `server/lib/tmdb.ts` (2 retries, 300 ms base equal-jitter backoff, 2 s cap, 429 `Retry-After` honored/capped); `TmdbClient` and `POST /api/settings/test` both use it; configurable retry options threaded through `HandleOptions`/route contexts for tests.
  - [x] Docs synced (requirements R3.7, design CP33 + error handling, RESEARCH §2.5, PLAN, AGENTS); `public/sw.js` bumped to `pandora-v10`.

---

## Task 11 — Plugin-scoped torrent search (sheet pills)

- [x] **11. Restrict the Find Torrents search to a single qBittorrent search plugin, chosen by pills in the sheet**
  - _Requirements:_ R11.1–R11.3; _Properties:_ CP25, CP26
  - _Context (verified 2026-12-26, see RESEARCH.md §6):_ qBittorrent `POST /api/v2/search/start` accepts `plugins` as `all`/`enabled`/`multi`, **a single plugin name**, or several joined with `|` (source: `src/webui/api/searchcontroller.cpp`), so a YTS-only search is `plugins=yts`. The local qBittorrent had 25 enabled plugins and **no `yts`** — YTS is no longer in the official plugin repo and the old official `yts.py` fails to install (search-plugins issue #419, Python type hints); the community-fixed v1.9 (`https://raw.githubusercontent.com/kyzv/qbittorrent-search-plugins/main/yts.py`, third-party — safe-scanned and installed via the app's own Plugins tab during verification).
  - [x] 11.1 **Red first** — `tests/property/qbt.test.ts` (CP25): with a stubbed fetch, `QbtClient.search(pattern, {plugin})` posts `plugins=<name>` when the name is in the enabled list, throws a validation error for unknown/disabled names **without starting a job**, posts `plugins=enabled` when `plugin` is absent, and always calls stop + delete in `finally`. `tests/property/pages.test.ts` (CP26): `buildPluginPills` emits ["all", …enabled plugins sorted by label], exactly one selection, selects `yts` iff present + enabled, falls back to "all" otherwise.
  - [x] 11.2 Backend: `QbtClient.search(pattern, opts?)` validates `opts.plugin` against the `plugins()` list it already fetches; `QbtPlugin` gained `fullName` (from `/api/v2/search/plugins`); `POST /api/qbt/search` accepts `plugin` in the payload; AGENTS.md qBittorrent search contract line updated (`plugins=<name>` or `enabled`).
  - [x] 11.3 Frontend: the torrent sheet gained a chip-scroller pill row under the query (All plugins + enabled plugins, `fullName` labels, **YTS default when installed**); selecting a pill re-runs the scoped search through the existing generation/abort lifecycle; states, filtering, ranking and download flow unchanged.
  - [x] 11.4 `public/sw.js` VERSION bumped to `pandora-v6`; `bun test` 160 pass / 0 fail; `bun run typecheck` clean; JS syntax checks green.
  - [x] 11.5 ego-browser verification against the live local qBittorrent v5.3.1 (full user workflow, real TMDB + real qBittorrent): movies browse ✓, TMDB search ✓, detail → sheet with 26→27 pills ✓, default All plugins before install ✓, scoped request `{"plugin":"thepiratebay"}` → Pirate Bay results ✓, download "Sent ✓" ✓, torrent appears on the Torrents page ✓, and after installing YTS the default pill became **YTS** with the auto-search scoped `{"plugin":"yts"}` returning real YTS results ✓. One bug found and fixed in this pass: qBittorrent 5.x `stoppedDL`/`stoppedUP` states (see P3). Screenshots in `/tmp/opencode/e2e-*.png`.

---

## Task 1 — Scaffold: basic HTML page served by `bun start`, deploy-ready

Make the repo a runnable, deployable project: a basic HTML page served by a Bun server started with `bun run start`, Basecoat assets vendored at build time, and the Homedroid deployment config in place.

- [x] **1. Scaffold: basic HTML + Bun server + deploy config**
  - _Requirements:_ R1.1–R1.8; `PLAN.md` §3, §6.5, §8, §9
  - _Properties:_ CP1, CP2, CP3, CP4
  - [x] 1.1 **Property tests first** in `tests/property/server.test.ts`:
    - **CP1 — static path containment (R1.6, invariant):** for any URL path (including `..`, encoded traversal, null bytes, backslashes), `resolveStaticPath(publicDir, path)` never resolves outside `publicDir`; malicious paths return rejected/null.
    - **CP2 — server config defaults (R1.2, invariant):** `resolveServerConfig(env)` defaults to `127.0.0.1:8787`; valid `HOST`/`PORT` env values are honored; invalid ports fall back safely.
    - **CP3 — API classification (R1.3, R1.7, invariant):** any request to `/api/health` returns 200 `{ok:true}`; any unknown `/api/*` path returns JSON 404.
    - **CP4 — SPA fallback (R1.4, R1.5, invariant):** `/` and any extension-less non-API GET path return `index.html` with HTML content type.
  - [x] 1.2 Run the new tests before implementing and confirm the expected failures (red — missing implementation, not import errors).
  - [x] 1.3 Create `package.json` (`type: "module"`; scripts `dev`, `build`, `start`, `test`, `typecheck`; dependency `basecoat-css@1.5.2`; devDependencies `fast-check`, `typescript`, `@types/bun`), `tsconfig.json` (strict, `noEmit`, includes `server/`, `scripts/`, `tests/`), `.gitignore` (`node_modules`, `data/`, `.DS_Store`), and commit `bun.lock` so Homedroid detects the Bun runtime.
  - [x] 1.4 `scripts/build.ts`: copy `basecoat.cdn.min.css` → `public/vendor/basecoat/basecoat.css` and `js/all.min.js` → `public/vendor/basecoat/all.min.js`; fail loudly with a non-zero exit if sources are missing; print a summary (R1.1).
  - [x] 1.5 `public/index.html` + `public/css/app.css` + `public/js/app.js`: basic mobile-first HTML shell (viewport `width=device-width, initial-scale=1, viewport-fit=cover`, `theme-color #0b0d12`, dark background, title "Pandora", local Basecoat CSS + `app.css`, "Pandora is running" placeholder + link to `/api/health`); minimal ES module (no framework, no build step).
  - [x] 1.6 `server/app.ts` + `server/index.ts`: request handler + `Bun.serve` binding `process.env.HOST ?? "127.0.0.1"` and `process.env.PORT ?? 8787`; `/api/health`; static files from `public/` with correct `Content-Type`; server-side path traversal protection; SPA fallback for unknown non-API GET paths; JSON 404 for unknown `/api/*`; startup log of listen address (R1.2–R1.7).
  - [x] 1.7 `.homedroid/pipeline.json`: pipeline step running `bun test` before each new version starts (R1.8).
  - [x] 1.8 Verify: `bun install && bun run build && bun test` green; `PORT=8790 bun run start` then `curl` `/` (HTML 200), `/api/health` (`{ok:true}`), `/movies/popular` (HTML shell), `/api/nope` (JSON 404); `public/vendor/basecoat/` contains both files.
  - [x] 1.9 Mark task `[x]` after all checks pass.

---

## Task 2 — Settings & persistence (Homedroid-safe)

- [x] **2. Settings store, API, connection tests**
  - _Requirements:_ R2.1–R2.6; `PLAN.md` §4, §5.1
  - _Properties:_ CP5, CP6, CP7, CP8, CP16 (URL input)
  - [x] 2.1 **Property tests first** in `tests/property/settings.test.ts`:
    - **CP5 — secret masking (R2.3, invariant):** for any settings values, the serialized masked view never contains any raw secret value, only hints and sources.
    - **CP6 — resolution precedence (R2.2, invariant):** for any saved/env combination, resolution is `saved → env → none` and the reported source matches the value used.
    - **CP7 — save semantics (R2.4, invariant + idempotence):** empty secret keeps the existing secret; explicit clear removes it; saving the same data twice yields an identical file.
    - **CP8 — storage location & permissions (R2.1, invariant):** settings path resolves outside the repo checkout (`$PANDORA_DATA_DIR` or `~/.config/pandora-homedroid/settings.json`); saved file mode is `0600`.
  - [x] 2.2 Confirm the new tests fail for the right reason before implementing (red).
  - [x] 2.3 `server/lib/settings.ts`: path resolution, load/save (atomic write, `0600`), env fallback (`TMDB_API_KEY`, `QBT_URL`, `QBT_API_KEY`, `QBT_USERNAME`, `QBT_PASSWORD`), masked view, defaults (`QBT_URL` → `http://127.0.0.1:8081` on Homedroid), credential validation.
  - [x] 2.4 Routes: `GET /api/settings`, `PUT /api/settings` (empty secret keeps, explicit clear flags, `http(s)` URL validation), `POST /api/settings/test` (live TMDB/qBittorrent checks + diagnostics).
  - [x] 2.5 Route-handler tests with injected fake `fetch` (no live credentials).
  - [x] 2.6 Mark `[x]` after `bun test` passes.

---

## Task 3 — TMDB backend proxy

- [x] **3. Allowlisted TMDB client, routes, normalization, cache**
  - _Requirements:_ R3.1–R3.6; `PLAN.md` §2.2, §5.1
  - _Properties:_ CP9, CP10, CP11
  - [x] 3.1 **Property tests first** in `tests/property/tmdb.test.ts`:
    - **CP9 — auth selection (R3.1, invariant):** tokens starting `eyJ` produce `Authorization: Bearer` and no `api_key`; any other credential produces `api_key` query and no Authorization header.
    - **CP10 — allowlisted requests (R3.2, R3.3, invariant):** every valid movie/TV filter maps to its allowlisted endpoint; unknown filters/types are rejected; Discover forwards only allowlisted params.
    - **CP11 — normalization & cache (R3.4, R3.5, invariant):** normalized cards always have the full shape (`id, title, posterPath, backdropPath, year, rating, overview`) and pagination meta; a second cached request performs no upstream fetch; page cap is 500.
  - [x] 3.2 Confirm red before implementing.
  - [x] 3.3 `server/lib/tmdb.ts` + `server/lib/cache.ts`: typed client, 8 s timeout, TTL cache (5 min lists/details, 1 h genres), normalization, page cap, error mapping.
  - [x] 3.4 Routes: `GET /api/tmdb/movies/:filter`, `/api/tmdb/tv/:filter`, `/api/tmdb/search`, `/api/tmdb/movie/:id`, `/api/tmdb/tv/:id` (`append_to_response=credits,external_ids,videos`), `/api/tmdb/genres/:type`.
  - [x] 3.5 Route-handler tests with stubbed `fetch`: shapes, cache hit, 401/404/timeout mapping, missing credentials → actionable not-configured error.
  - [x] 3.6 Mark `[x]` after `bun test` passes.

---

## Task 4 — qBittorrent backend + title matcher

- [x] **4. qBittorrent client, search lifecycle, title filter/rank, download, torrents, plugins**
  - _Requirements:_ R4.1–R4.6; `PLAN.md` §2.3, §5.1–§5.4
  - _Properties:_ CP12, CP13, CP14, CP15, CP16
  - [x] 4.1 **Property tests first**:
    - `tests/property/match.test.ts` — **CP14 (R4.3, invariant + idempotence):** `normalizeName` is idempotent, strips diacritics/case/punctuation; returned rows always contain every significant title token as exact/prefix token; sorted by score then seeders/leechers descending; never more than 50 rows; year/season boost behaves; non-matching seasons sink when markers exist; safe on empty/short input.
    - `tests/property/qbt.test.ts` — **CP12 (R4.1, invariant):** API-key mode sends `Authorization: Bearer`; cookie mode captures `SID`/`QBT_SID_<port>`, sends `Referer`/`Origin`, and re-logins exactly once after 403. **CP13 (R4.2, invariant):** for success, timeout, and upstream error, both `stop` and `delete` are called. **CP15 (R4.4, invariant):** `downloadTorrent` with `pluginName` when known, `torrents/add` fallback when missing or failing. **CP16 (R4.6, invariant):** `guardBaseUrl` accepts only `http(s)` and strips credentials.
  - [x] 4.2 Confirm red before implementing.
  - [x] 4.3 `server/lib/match.ts`: pure title filter/rank per plan §5.2 step 5.
  - [x] 4.4 `server/lib/qbt.ts`: auth strategies, timeouts, typed errors, search lifecycle with `finally` cleanup, download flow, torrents/transfer/pause/resume, plugins list/install.
  - [x] 4.5 Routes: `POST /api/qbt/search`, `POST /api/qbt/download`, `GET /api/qbt/torrents`, `POST /api/qbt/torrents/:hash/:action`, `GET /api/qbt/plugins`, `POST /api/qbt/plugins/install`.
  - [x] 4.6 Route tests with stubbed `fetch` for success/409/no-plugin/timeout/error states.
  - [x] 4.7 Mark `[x]` after `bun test` passes.

---

## Task 5 — Mobile shell, Basecoat, native-feel components, PWA

- [x] **5. Mobile-first app shell + native components + PWA assets**
  - _Requirements:_ R5.1–R5.6; `PLAN.md` §6.2, §6.5, §7.1–§7.4
  - _Properties:_ CP17, CP18
  - [x] 5.1 **Property tests first** in `tests/property/frontend.test.ts`:
    - **CP17 — HTML escaping (R5.4, invariant):** `escapeHtml` escapes `< > & " '` for any string; rendered templates contain no injected markup characters.
    - **CP18 — route matching (R5.4, invariant):** every declared route pattern maps to the right page/params; `/tv/:filter` vs `/tv/:id` disambiguate; unknown paths map to not-found.
    - Plus helpers: `format.js` (bytes, runtime, dates, TMDB image URLs) and route-filter maps.
  - [x] 5.2 Confirm red before implementing.
  - [x] 5.3 `public/index.html`: full mobile shell meta (`viewport-fit=cover`, `theme-color`, iOS web-app tags, `mobile-web-app-capable`), local Basecoat + `app.css`, `<main id="app">`, live region, toast container, update toast.
  - [x] 5.4 `public/css/app.css`: mobile-first native design system — system fonts, safe-area padding, `100dvh`/`100vh` fallback, blurred header/tab bar, large-title header, bottom sheets, segmented control, chip scroller (`scroll-snap`), 2-column poster grid, skeletons, press states, 44×44 targets, inputs ≥ 16 px, `overscroll-behavior`, dark + light theme, reduced-motion rules.
  - [x] 5.5 Components in `public/js/components/`: `tab-bar.js`, `app-header.js`, `bottom-sheet.js`, `segmented.js`, `chip-scroller.js`, `poster-card.js`, `poster-grid.js`, `transitions.js`, `haptics.js`, `toast.js`, `skeleton.js`, `app-shell.js`.
  - [x] 5.6 `public/js/router.js`, `app.js`, `api.js`, `format.js`, `icons.js`: history router with params/cleanup/scroll restore/transition direction; fetch wrapper with unified errors; inline Lucide SVG icons.
  - [x] 5.7 PWA assets: `public/manifest.webmanifest`, `scripts/gen-icons.ts` + generated icons, `public/sw.js` (versioned precache, capped image cache, network-first `/api/tmdb/*`, network-only `/api/qbt/*` + `/api/settings*`, offline fallback), `public/offline.html`, offline/install banner handling.
  - [x] 5.8 Verify: `bun run build` assets present; `bun test`; syntax-check every `public/js/**/*.js`.
  - [x] 5.9 Mark `[x]` after checks pass.

---

## Task 6 — Browse pages: Movies, TV, Search

- [x] **6. Movies, TV, Search pages with filters + infinite scroll**
  - _Requirements:_ R6.1–R6.3; `PLAN.md` §6.1, §6.3, §7.3 items 2–3
  - _Properties:_ CP20
  - [x] 6.1 **Property tests first** in `tests/property/browse.test.ts` — **CP20 (R6.1–R6.3, stateful model):** the list reducer dedupes by id, appends pages, stops at `totalPages`/500, resets on filter change, caches per filter key; filter definitions cover every movie/TV filter; discover query builder validates genre/year/rating/sort.
  - [x] 6.2 Confirm red before implementing.
  - [x] 6.3 `public/js/list.js`: infinite-scroll controller (`IntersectionObserver` sentinel 600 px, dedupe, end state, error+retry, per-filter cache, skeletons).
  - [x] 6.4 `public/js/pages/movies.js`: large title, chip scroller (Trending Day/Week, Popular, Top Rated, Now Playing, Upcoming, Discover), Discover bottom sheet (genres, year, min rating, sort), 2-column grid, infinite scroll.
  - [x] 6.5 `public/js/pages/tv.js`: same for TV filters (Trending Day/Week, Popular, Top Rated, On The Air, Airing Today, Discover with first-air year).
  - [x] 6.6 `public/js/pages/search.js`: autofocused 16 px field, Movies/TV segmented control, recent searches (localStorage), debounce, infinite scroll, empty/error states.
  - [x] 6.7 Mark `[x]` after `bun test` passes.

---

## Task 7 — Detail pages + Torrent bottom sheet

- [x] **7. Movie/TV detail pages and the torrent search sheet**
  - _Requirements:_ R7.1–R7.3; `PLAN.md` §6.4, §7.3 items 4–5
  - _Properties:_ CP19
  - [x] 7.1 **Property tests first** in `tests/property/detail.test.ts` — **CP19 (R7.2, R7.3, invariant):** prefill builder produces `Title Year` for movies and `Title S01` (zero-padded) for TV for any title/year/season; season list derivation from TMDB seasons; error message mapping covers every qbt error state (409, no plugins, unconfigured, unreachable, partial, empty).
  - [x] 7.2 Confirm red before implementing.
  - [x] 7.3 `public/js/pages/movie-detail.js` and `tv-detail.js`: full-bleed backdrop + gradient, poster, title/year, rating/runtime/genres, expandable overview, cast scroller, TV season chips, sticky "Find Torrents" CTA, back button, shared-element transition hook.
  - [x] 7.4 `public/js/components/torrent-sheet.js`: bottom sheet ~90dvh with drag handle/snap/dismiss/focus trap, header "Torrents — <Title>", prefilled editable query + season selector, auto-search, sticky search input, result rows (clamped filename, size, seeders/leechers, site, Download → busy → "Sent ✓"), skeleton/empty/partial/error/unconfigured/no-plugin states with links.
  - [x] 7.5 Wire `POST /api/qbt/download` with per-row busy state, haptic tap, toast feedback.
  - [x] 7.6 Mark `[x]` after `bun test` passes.

---

## Task 8 — Torrents page + Settings page

- [x] **8. qBittorrent activity page and settings panel**
  - _Requirements:_ R8.1–R8.2; `PLAN.md` §4, §7.3 items 6–7
  - _Properties:_ CP21, CP22
  - [x] 8.1 **Property tests first** in `tests/property/pages.test.ts`:
    - **CP21 (R8.1, invariant):** torrent state filter mapping (All/Downloading/Seeding/Completed/Stopped) partitions states correctly; formatting helpers for size/progress/ETA/speed are deterministic.
    - **CP22 (R8.2, invariant):** settings form payload builder omits empty secrets (keep existing), includes explicit clear flags, and validates qBittorrent URLs.
  - [x] 8.2 Confirm red before implementing.
  - [x] 8.3 `public/js/pages/torrents.js`: large title, 2 speed stat cards, segmented state filter, torrent cards with progress/state/size/seeds/speed/ETA + 44 px pause/resume, refresh button + 3 s polling while visible, plugin diagnostics card (version, plugin count, Python hint) + install-plugin-by-URL helper.
  - [x] 8.4 `public/js/pages/settings.js`: grouped inset cards (TMDB credential, qBittorrent URL + API key + collapsible username/password), Test buttons with inline diagnostics, Save/Clear, source badges (`saved`/`env`/`none`), theme override, toasts; never renders stored secrets.
  - [x] 8.5 Mark `[x]` after `bun test` passes.

---

## Task 9 — Desktop enhancement, polish, full verification

- [x] **9. Tablet/desktop enhancement + verification pass**
  - _Requirements:_ R9.1–R9.2; `PLAN.md` §7.1, §7.3 item 8, §11
  - [x] 9.1 Desktop/tablet CSS ≥ 768 px: 3–5 column poster grid, optional left rail replacing the bottom tab bar, centered max-width content; check 768 and 1280 px layouts.
  - [x] 9.2 Polish: reduced motion, focus-visible rings, aria labels/live regions, keyboard operation of tab bar/sheets/segmented control, skeletons, empty states, toasts.
  - [x] 9.3 Run full static verification: `bun test`, `bun run typecheck`, syntax check every `public/js/**/*.js`, `bun run build` assets present.
  - [x] 9.4 Browser verification (Interceptor, real Chrome, device emulation) against local stub TMDB + stub qBittorrent servers — **mobile first**: 390×844 primary, 360×800, 430×932. Screenshot every screen; zero console errors; measure every interactive target ≥ 44×44 px; inputs ≥ 16 px; bottom-sheet drag/dismiss; tab bar safe area; poster→detail transition; download states; pause/resume; settings save. Then 768 and 1280 px; offline reload; reduced-motion; View Transitions fallback.
  - [x] 9.5 Production-style run on `PORT=8790`: `/`, `/api/health`, SPA fallback, and API routes respond as expected.
  - [x] 9.6 Mark `[x]` after all checks pass.

---

## Task 10 — Final docs + deploy notes

- [x] **10. Sync README / AGENTS / docs with the shipped app**
  - _Requirements:_ R10.1; `PLAN.md` §8, §10 step 10
  - [x] 10.1 Update `README.md` with actual commands/behaviour, Homedroid deployment values (port 8790, build/start, pipeline, env vars, hooks), qBittorrent module prerequisites (admin password, Python + search plugins, `LocalHostAuth`), HTTPS/PWA install note, verification evidence, API routes, env table, and screenshots in `docs/screenshots/`.
  - [x] 10.2 Update `AGENTS.md`, `docs/requirements.md`, `docs/design.md`, and `docs/PLAN.md` if any file names, scripts, or constraints changed during implementation — synced actual repository layout, module list, tests, commands, verification method, and pipeline contents.
  - [x] 10.3 Mark `[x]`.
