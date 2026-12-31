# Pandora HomeDroid — Implementation Plan (v2)

A basic installable PWA that browses movies and TV shows from TMDB, finds torrents through qBittorrent's search engine, and sends them to qBittorrent for download. Built **mobile-screen-first with a native-app feel** in **vanilla JavaScript with Basecoat (the shadcn/ui look for plain HTML)**, and deployed with **Homedroid's basic deployment engine** (Git deployment, Bun runtime).

Status: **All 10 original tasks complete plus the Watchlist feature** (`.kiro/specs/watchlist/`) — the app is built, verified, and documented: scaffold + settings store/API + TMDB proxy + qBittorrent backend/title matcher + mobile shell/components/PWA + browse/search pages + detail pages/torrent sheet + torrents/settings pages + tablet/desktop enhancement + final docs + watchlist store/API/page/detail bookmark toggle. Port **8790** confirmed.

📚 **Research notes:** [`RESEARCH.md`](./RESEARCH.md) — every source, URL, and finding behind this plan.

📋 **Executable spec (kiro-wf):** [`requirements.md`](./requirements.md) (EARS acceptance criteria), [`design.md`](./design.md) (interfaces + correctness properties), [`tasks.md`](./tasks.md) (ordered task queue). Watchlist spec: [`.kiro/specs/watchlist/requirements.md`](../.kiro/specs/watchlist/requirements.md), [`design.md`](../.kiro/specs/watchlist/design.md), [`tasks.md`](../.kiro/specs/watchlist/tasks.md).

---

## 1. Scope

| In scope | Out of scope (v1) |
|---|---|
| Movies & TV sections with every TMDB list filter + infinite scroll | User accounts / app-level login |
| TMDB search (movies + TV) | Push notifications |
| Detail pages with a "Find Torrents" popup and a Watchlist bookmark toggle | Offline TMDB reading (app shell + cached images only) |
| Watchlist page (`/watchlist`): All/Movies/TV filters, tile remove, empty/error/Retry states; persisted server-side outside the checkout | Multi-user or shared lists |
| qBittorrent search, backend-filtered by title, one-click download | Season-pack automation |
| qBittorrent page: live torrent list, transfer speeds, pause/resume | RSS, categories/tags management |
| Settings panel: TMDB key, qBittorrent URL + API key or user/pass, connection tests | Multi-user hosting |
| PWA: manifest, hand-written service worker, icons, installable | |
| Homedroid deployment wiring: Bun runtime, env, pipeline tests, deploy notes | Homedroid fork / APK changes |

---

## 2. Verified facts

Full research notes, sources, and links: **[`RESEARCH.md`](./RESEARCH.md)** (§1 Homedroid, §2 TMDB, §3 qBittorrent, §4 Basecoat, §5 mobile PWA).

### 2.1 Homedroid deployment engine (researched 2026-12-25, repo v2.1.0)

Sources: `README.md`, `docs/guides/deploy-hooks.md`, `site/guides/deploy/index.html`, `app/src/main/java/dev/homedroid/Deploys.kt`, `DeployCore.kt`, `app/src/main/assets/apps.json` — see [`RESEARCH.md` §1](./RESEARCH.md#1-homedroid--the-deployment-target).

- **What it is:** an Android app that runs an Alpine (proot) home server on a phone; **Deployments** take a Git repo (or uploaded archive), build it inside `/srv/<id>`, and run it as a supervised process with **`$PORT`, `HOST=0.0.0.0`, `NODE_ENV=production`** set by Homedroid. Ports must be **1024–65535** and not reserved (reserved includes 2019, 2283, 5432, 6379, 8022, 8080, 8081, 8090, 8091, 8096, 8123, 8800, 8801, …).
- **Runtime detection (in order):** `deno.json` → **`bun.lock`/`bun.lockb` → Bun** → `composer.json`/`package.json` → node → go → python → php → static. **Commit `bun.lock`** so the project is detected as Bun (before Node's `package.json` rule).
- **Bun runtime on the phone:** Homedroid installs **Bun 1.3.0** (musl build, checksum-verified) if absent, runs **`bun install`**, then **`bun run build`** if `package.json` has a `build` script, then starts with **`bun run start`** if present (else `index.ts`/`server.ts`). Code must stay Bun 1.3.0-compatible.
- **Static sites:** `static` runtime serves `dist|build|public|out|_site` with Caddy `file-server`. We use the **Bun runtime instead** because we need an API proxy (TMDB + qBittorrent CORS, key storage, search filtering).
- **Redeploy wipes the project folder:** on each deploy `git reset --hard FETCH_HEAD` followed by **`git clean -fdx -e node_modules -e .venv`**. ⚠️ Anything untracked or gitignored inside `/srv/<id>` (e.g. `data/settings.json`) is deleted on every deploy. Persistent settings must live **outside the checkout**.
- **Pipelines:** `.homedroid/pipeline.json` (or deployment settings) lists steps run after install/build, before the new version starts. A failed step stops the deploy and **keeps the previous version running**. Good place for `bun test`.
- **Triggers:** auto-deploy polls the branch every **5 minutes**; GitHub push webhook `POST /hooks/github/<id>` (HMAC `X-Hub-Signature-256`, needs a publicly reachable phone); deploy hook `POST /hooks/deploy/<id>?wait=1` with `Authorization: Bearer <deploy token>` from CI; archives up to 512 MB.
- **Homedroid's bundled qBittorrent module:** port **8081**, Web UI user `admin` with a generated password shown on the module card (`/var/lib/qbittorrent/.homedroid-webui`), downloads go to `/media/Downloads`, and **`WebUI\LocalHostAuth=true`** — every connection, including from the phone itself, must log in. qBittorrent's search engine needs **Python on the phone and installed search plugins**, neither of which the module installs by default (must be set up in the Homedroid Alpine environment / qBittorrent Web UI).

### 2.2 TMDB API v3 — `https://api.themoviedb.org`

Full notes: [`RESEARCH.md` §2](./RESEARCH.md#2-tmdb-api).

- **Auth:** v3 API key as `api_key` query param, **or** v4 Read Access Token as `Authorization: Bearer <token>`. Settings accepts either and auto-detects (token starting `eyJ` → Bearer).
- **Images:** `https://image.tmdb.org/t/p/{w200|w342|w500|w780|w1280|original}{poster_path|backdrop_path}`.
- **Paginated lists** (`?page=N` → `page`, `total_pages`, `total_results`, `results[]`; max 500 pages):

| Section | Filter key | Endpoint |
|---|---|---|
| Movies | Trending day/week | `/3/trending/movie/{day\|week}` |
| Movies | Popular · Top Rated · Now Playing · Upcoming | `/3/movie/{popular\|top_rated\|now_playing\|upcoming}` |
| Movies | Discover | `/3/discover/movie` (`with_genres`, `primary_release_year`, `vote_average.gte`, `sort_by`) |
| TV | Trending day/week | `/3/trending/tv/{day\|week}` |
| TV | Popular · Top Rated · On The Air · Airing Today | `/3/tv/{popular\|top_rated\|on_the_air\|airing_today}` |
| TV | Discover | `/3/discover/tv` (`with_genres`, `first_air_date_year`, `vote_average.gte`, `sort_by`) |
| Search | Movies / TV | `/3/search/{movie\|tv}?query=&page=` |
| Details | Movie / TV | `/3/movie/{id}`, `/3/tv/{id}` (`append_to_response=credits,external_ids,videos`) |
| Meta | Genres | `/3/genre/{movie\|tv}/list` |

### 2.3 qBittorrent WebUI API v2 (wiki: WebUI API 5.0)

Full notes: [`RESEARCH.md` §3](./RESEARCH.md#3-qbittorrent-webui-api-v2).

- **Auth modes:** **API key** (`Authorization: Bearer qbt_…`, qBittorrent **≥ 5.2.0 / Web API ≥ 2.14.1**, cannot call `/auth/*`) **or cookie session** (`POST /api/v2/auth/login` form `username`, `password` → `SID` or `QBT_SID_<port>` cookie; send `Referer`/`Origin` equal to the qbt host; on 403 re-login). Homedroid's bundled qBittorrent uses `admin` + generated password, so **username/password is the reliable primary path there; API key is supported when the server is ≥ 5.2**.
- **Endpoints:** `/api/v2/app/version`; `/api/v2/search/plugins`; `/api/v2/search/start` (`pattern`, `plugins=enabled`, `category=all` → `{id}`; **409** when 5 jobs already running); `/api/v2/search/status?id=`; `/api/v2/search/results?id=` (`{results:[{fileName,fileSize,fileUrl,descrLink,siteUrl,nbSeeders,nbLeechers,engineName?}], status, total}`); `/api/v2/search/stop` (`id`); `/api/v2/search/delete` (`id`); **`POST /api/v2/search/downloadTorrent`** form `torrentUrl`, `pluginName` (POST-only since 5.3.0; magnets added directly, `.torrent` fetched via plugin); fallback `POST /api/v2/torrents/add` form `urls=`; `/api/v2/torrents/info`, `/api/v2/transfer/info`, `/api/v2/torrents/stop|start` (`hashes=`).

### 2.4 shadcn look in vanilla JS — Basecoat

Full notes: [`RESEARCH.md` §4](./RESEARCH.md#4-shadcnui-in-vanilla-js--basecoat).

- **Basecoat CSS 1.5.2** (`basecoat-css` npm package, MIT): shadcn/ui's look and component semantics in **plain HTML + small vanilla JS**, 66+ components (`button`, `card`, `input`, `badge`, `dialog` via native `<dialog>`, `tabs`, `sidebar`, `sheet`/drawer, `select`, `dropdown-menu`, `toast`, `skeleton`, `spinner`, `empty`, `progress`, `switch`, `theme-switcher`, …), native `<dialog>`/popover, keyboard accessible, dark mode via `html.dark`, themeable with shadcn CSS variables.
- **Delivery:** no CDN at runtime. `basecoat-css` is the only dependency; `bun run build` copies `dist/basecoat.cdn.min.css` and `dist/js/all.min.js` (plus icons we inline as Lucide SVGs) from `node_modules` into `public/vendor/basecoat/`. We add one small hand-written `public/css/app.css` for layout utilities (poster grid, spacing) and theme overrides. No Tailwind CLI, no bundler, no native binaries on the phone.

---

## 3. Architecture

```
┌──────────────────── Browser (PWA, vanilla JS) ────────────────────┐
│  public/index.html + ES modules (public/js/*.js) — no build step  │
│  Basecoat CSS/JS (shadcn look) · hand-written sw.js + manifest    │
│  /movies/*  /tv/*  /search  /movie/:id  /tv/:id  /torrents        │
│  /watchlist  /settings        TorrentModal on detail pages        │
└──────────────┬────────────────────────────────────────────────────┘
               │ same-origin /api/*   (keys never leave the server)
┌──────────────▼──────────── Bun 1.3 server (TypeScript) ───────────┐
│  Bun.serve: /api/tmdb/* /api/qbt/* /api/settings /api/watchlist*  │
│             + static public                                       │
│  server/lib/tmdb.ts qbt.ts match.ts settings.ts watchlist.ts ...  │
│  settings → ~/.config/pandora-homedroid/settings.json (0600)      │
│  watchlist → ~/.config/pandora-homedroid/watchlist.json (0600)    │
│             or env vars from the Homedroid deployment             │
└─────────┬──────────────────────────────────┬──────────────────────┘
          │ api.themoviedb.org               │ http://127.0.0.1:8081 (Homedroid qBittorrent)
          ▼                                  ▼
      TMDB v3 API                      qBittorrent WebUI API v2
```

- **Frontend:** vanilla JS, plain ES modules, **no framework, no bundler, no transpiler**. History-API router (~80 lines), small `h()`/template helpers, per-page mount functions, `AbortController` for stale fetches. Icons are inline Lucide SVG strings.
- **Backend:** TypeScript on **Bun 1.3.0-compatible APIs** (`Bun.serve`, `Bun.file`, `Bun.password` not needed). **Zero runtime dependencies** (tiny hand-rolled router) — only `basecoat-css` as a dependency to vendor assets. `bun test` for unit tests.
- **Why a backend:** browsers can't call qBittorrent directly (no CORS headers, mixed content), search filtering must happen server-side, and keys stay off the client.
- **Ports:** local dev server `http://localhost:8787`; on Homedroid, **port 8790** (confirmed) passed as `$PORT`; the server always binds `process.env.HOST ?? "127.0.0.1"` and `process.env.PORT ?? 8787`.

---

## 4. Settings & persistence (Homedroid-aware)

- **Storage location:** `$PANDORA_DATA_DIR/settings.json`, else `~/.config/pandora-homedroid/settings.json` (inside the phone's Alpine rootfs — **outside `/srv/<id>`**, so `git clean -fdx` on redeploy does not delete it), mode `0600`, directory created on save. On dev machines the same `~/.config/...` path is used.
- **Env fallback (optional, Homedroid deployment environment):** `TMDB_API_KEY`, `QBT_URL`, `QBT_API_KEY`, `QBT_USERNAME`, `QBT_PASSWORD`. Resolution per field: saved panel value → env var → unset. `GET /api/settings` reports the source (`saved` / `env` / `none`) and a masked hint (`••••abcd`); raw secrets are never sent to the browser. On dev machines Bun also auto-loads a gitignored `.env` from the repo root (template: `.env.example`) — paste local keys there and restart; on Homedroid use deployment env vars instead, since `git clean -fdx` wipes `.env`.
- **Settings panel fields:** TMDB credential (v3 key or v4 token); qBittorrent URL (default `http://127.0.0.1:8081` when on Homedroid, validated `http(s)://`); qBittorrent API key; collapsible "Username & password instead" (admin / module-card password); **Test TMDB** and **Test qBittorrent** buttons (live check: TMDB `/3/configuration`; qbt `/app/version` + count of enabled search plugins + whether Python/py search is usable, reported as readable diagnostics). **Test buttons save pending form changes first** (R8.3) so a just-typed token reaches the API before the test runs; Save button with Basecoat toast.
- **Appearance (device-local themes):** Dark / Light / System segmented control plus a gallery of 10 WCAG-AA OTT-inspired presets (`public/js/themes.js` registry, `public/css/themes.css` token overrides), each with dark and light palettes verified over 11 contrast pairs. An inline pre-paint script in `public/index.html` applies saved mode/preset before first paint and syncs `<meta name="theme-color">`; `watchSystemTheme()` reacts live to OS color-scheme changes only when mode is `system`. Prefs persist in `localStorage` keys `pandora-theme-mode` (legacy fallback `pandora-theme`) and `pandora-theme-preset`, never in `/api/settings`. `manifest.webmanifest` keeps `theme_color: "#0b0d12"` (static install metadata) and `public/offline.html` remains a standalone dark fallback.
- Empty secret fields on save mean "keep existing"; a Clear button removes a saved secret so an env value applies again.
- **Watchlist persistence:** `$PANDORA_DATA_DIR/watchlist.json`, else `~/.config/pandora-homedroid/watchlist.json` (directory `0700`, file `0600`, atomic writes via temp file + rename, sanitized on load). Same location rule as settings: **outside `/srv/<id>`**, so a Homedroid redeploy (`git reset --hard` + `git clean -fdx`) never deletes saved titles. Shape: `{ version: 1, items: [{ mediaType, id, title, posterPath, year, rating, addedAt }] }`, keyed by `mediaType:id`; server assigns/preserves `addedAt` and returns newest-first with a deterministic key tie-breaker.

---

## 5. Backend design

### 5.1 Routes

| Route | Behavior |
|---|---|
| `GET /api/settings` | Masked settings, `source` per field, `configured` flags |
| `PUT /api/settings` | Save fields (empty secret = keep; explicit `clear` flags) |
| `POST /api/settings/test` | `{service:"tmdb"\|"qbt"}` → live check + diagnostics (version, plugins, python hint) |
| `GET /api/tmdb/movies/:filter` | Filters: `trending-day, trending-week, popular, top-rated, now-playing, upcoming, discover`; `page` + discover params; normalized cards (`id, title, posterPath, backdropPath, year, rating, overview`) |
| `GET /api/tmdb/tv/:filter` | `trending-day, trending-week, popular, top-rated, on-the-air, airing-today, discover` |
| `GET /api/tmdb/search` | `?type=movie\|tv&query=&page=` |
| `GET /api/tmdb/movie/:id`, `/api/tmdb/tv/:id` | Details + credits + external ids + genres + seasons |
| `GET /api/tmdb/genres/:type` | Genre lists for Discover |
| `POST /api/qbt/search` | `{query, matchTitle, year?, season?, plugin?}` → start (`plugins=<name>` when `plugin` matches an enabled plugin, else `enabled`), poll, collect, clean up, filter/rank, return matches |
| `POST /api/qbt/download` | `{fileUrl, pluginName?}` → add to qBittorrent |
| `GET /api/qbt/torrents` | Normalized torrent list + transfer info (dl/up speed, free space if available) |
| `POST /api/qbt/torrents/:hash/:action` | `pause` / `resume` |
| `GET /api/qbt/plugins` | Installed search plugins (name, enabled, category count) |
| `POST /api/qbt/plugins/install` | `{url}` → `POST /api/v2/search/installPlugin` (optional helper for the Torrents page when no plugins exist) |
| `GET /api/watchlist` | `{ items }` newest-first watchlist entries |
| `GET /api/watchlist/:mediaType/:id` | `{ saved, item? }` (`mediaType` = `movie` \| `tv`) |
| `PUT /api/watchlist/:mediaType/:id` | Body `{ title, posterPath?, year?, rating? }` normalized/validated → `{ item, created }`; preserves `addedAt` on update |
| `DELETE /api/watchlist/:mediaType/:id` | `{ removed }`; idempotent |
| non-API `GET` | Static files from `public/`; unknown non-file paths → `index.html` (SPA fallback); unknown `/api/*` → JSON 404 |

Watchlist API errors: malformed JSON/validation → `400`, unknown path → `404`, wrong method → `405`, storage failure → `500`, all with JSON error shape. The browser never receives secrets; watchlist calls are same-origin under `/api/watchlist*`.

TMDB proxy is **allowlisted** (enum of upstream paths + fixed query params), not an open proxy. In-memory TTL cache: 5 min lists/details, 1 h genres. Transient TMDB failures (network/timeout, 5xx, 429, HTML CloudFront 403, malformed body) retry up to 2 times with bounded backoff; auth/404 are not retried and HTML 403 is reported as upstream (`tmdb_error`), not a credential error (R3.7). qBittorrent routes are never cached.

### 5.2 Torrent search flow (`POST /api/qbt/search`)

1. `pattern = query` (UI prefills `"<Title> <Year>"` for movies, `"<Title> S01"` for TV; editable).
2. `POST /search/start` `{pattern, plugins:"enabled", category:"all"}` → `{id}`. `409` → "qBittorrent already has 5 searches running". If `/search/plugins` has no enabled plugins → actionable error ("No search plugins installed in qBittorrent" + Homedroid hint: needs Python + plugins).
3. Poll `GET /search/status?id=` every 500 ms until `Stopped` or **15 s timeout** (then stop and return partial results with `partial: true`).
4. `GET /search/results?id=`; in `finally`: `POST /search/stop` (if running) + `POST /search/delete` so the job slot never leaks.
5. **Filter & rank in backend (`server/lib/match.ts`, pure functions):**
   - Normalize: lowercase, NFKD strip diacritics, `. _ - [ ] ( )` → space, collapse whitespace, tokenize.
   - **Hard filter:** every significant title word (length ≥ 2, minus stop-words `the, a, an, of, and, to, in`) must appear in the filename token list as an exact token or a prefix of a token (handles `spiderman` vs `spider man`). Any missing token → dropped.
   - **Movie year:** standalone year token in filename → ranking boost (not a hard requirement).
   - **TV season:** regex `s0?N`, `season N`, or `Nx\d+` for the chosen season → boost; when any results carry the season marker, non-matching ones sink below them.
   - Sort: title-match strength → season/year match → seeders desc → leechers desc. Cap 50 rows.
   - Row shape: `fileName, sizeBytes, seeders, leechers, siteUrl, descrLink, fileUrl, pluginName, score`.
6. Response: `{results, totalRaw, partial, pattern}`.

### 5.3 Download flow (`POST /api/qbt/download`)

1. `pluginName` present → `POST /api/v2/search/downloadTorrent` form `torrentUrl=fileUrl&pluginName=pluginName` (always POST).
2. On failure or missing plugin name: magnet or `.torrent` `fileUrl` → `POST /api/v2/torrents/add` form `urls=fileUrl`.
3. Plugin name source: `engineName` from the result when present; else match `siteUrl` host against `/search/plugins` `url` host; else skip step 1.
4. Return `{ok, via, message}`; UI disables that row's button and shows "Sent to qBittorrent ✓". Optionally pass `sequentialDownload=true`? No — keep defaults matching qBittorrent/Homedroid.

### 5.4 qBittorrent client (`server/lib/qbt.ts`)

- Auth strategy: API key → `Authorization: Bearer`; else login → capture `Set-Cookie` (`SID` or `QBT_SID_<port>`, whatever name the server returns) → send with `Referer`/`Origin` = base URL → on 403 re-login once and retry.
- 8 s timeout per upstream call; typed errors (`QbtAuthError`, `QbtUnreachableError`, `QbtSearchError`, `QbtNotConfiguredError`) mapped to readable messages.
- Base URL SSRF guard: only `http/https`, strip credentials from URL.

---

## 6. Frontend design (vanilla JS + Basecoat)

### 6.1 Routes & pages

| Route | Page | Contents |
|---|---|---|
| `/` | → `/movies/trending-week` | |
| `/movies/:filter` | **Movies** (`public/js/pages/movies.js`) | Poster grid; filter pills: Trending (Day/Week), Popular, Top Rated, Now Playing, Upcoming, Discover. Discover panel: genre chips, year, min rating, sort (`popularity.desc`, `vote_average.desc`, `primary_release_date.desc`). Infinite scroll. |
| `/tv/:filter` | **TV Shows** (`public/js/pages/tv.js`) | Same with Trending (Day/Week), Popular, Top Rated, On The Air, Airing Today, Discover (genre, first-air year, min rating, sort). |
| `/search` | Search | Movies / TV tabs, debounced TMDB search, infinite scroll |
| `/movie/:id` | Movie detail (`public/js/pages/movie-detail.js` + `detail-page.js`) | Backdrop, poster, title/year, rating, runtime, genres, overview, cast strip, **Watchlist bookmark toggle** beside the sticky **"Find Torrents"** button → `TorrentModal` |
| `/tv/:id` | TV detail (`public/js/pages/tv-detail.js` + `detail-page.js`) | Same + season selector (drives prefill `Title S01`) + **Watchlist bookmark toggle** + **"Find Torrents"** → `TorrentModal` |
| `/watchlist` | Watchlist (`public/js/pages/watchlist.js`) | Server-fresh list, newest-first poster grid, All/Movies/TV segmented filter, tile link to detail plus sibling 44×44 remove button, empty state linking Movies/TV, error state with Retry |
| `/torrents` | qBittorrent page | Speed cards (download/upload), filter pills (All, Downloading, Seeding, Completed, Stopped), torrent rows with progress bar, state, size, seeds/peers, speed, ETA, pause/resume; refresh every 3 s while visible; plugin diagnostics card (version, plugin count, install-plugin-by-URL, Homedroid Python hint) |
| `/settings` | Settings | Fields + Test buttons + Save/Clear, diagnostics output, env/saved source badges, Appearance mode toggle + 10-preset theme gallery + Reset to default |

Movies, TV, and Search show an accessible 44×44 **Watchlist** header action linking to `/watchlist`; the five-tab bottom bar (Movies, TV, Search, Torrents, Settings) is unchanged. Detail-page bookmark toggle state: optimistic begin (only when status is known), pending/disabled duplicate guard, commit to server state, exact rollback + error toast on failure, `aria-pressed`/`aria-busy`/dynamic labels, never renders saved when status is unknown.

### 6.2 Basecoat (shadcn) components used

Basecoat gives tokens, styling, and primitives: `button`, `card`, `input`, `label`, `field`, `badge`, `dialog` (sheet base — native `<dialog>`), `select`, `switch`, `skeleton`, `spinner`, `empty`, `progress`, `toast`, `theme-switcher` (dark default). Layout/navigation is **mobile-first custom components** (§7.2): bottom tab bar, large-title header, bottom sheet, segmented control, chip scroller, poster card. `window.basecoat.initAll()` after dynamic renders; `deferMutations()` around batched DOM updates. Inline Lucide SVGs (no icon package).

### 6.3 Key modules

- `public/js/router.js` — history router: `pushState` navigate, `popstate`, route params, per-route mount/cleanup (`AbortController`), scroll restore per route.
- `public/js/api.js` — typed-ish `fetch` wrappers for backend; unified error shape.
- `public/js/list.js` — infinite list controller: page state, `IntersectionObserver` sentinel (600px rootMargin), dedupe by id, stop at `totalPages`/500, error+retry row, per-filter in-memory cache for instant back-navigation.
- `public/js/components/poster-grid.js`, `torrent-modal.js`, `app-shell.js` (nav, offline banner, install prompt), `bookmark-button.js`, `toast.js`.
- `public/js/watchlist.js` — pure watchlist helpers (`WATCHLIST_FILTERS`, `normalizeWatchlistFilter`, `watchlistKey`, `watchlistEntryFromDetail`, `filterWatchlist`, `createToggleState`, `watchlistToggleReducer`).
- `public/js/pages/*.js` — `movies/`, `tv/`, `search`, `movie-detail`, `tv-detail`, `watchlist`, `torrents`, `settings`.
- `public/js/format.js` — bytes, runtime, dates, image URLs.
- `public/js/themes.js` — pure OTT theme registry (`THEME_PRESETS`), WCAG contrast helpers, mode/preset resolvers, local persistence with legacy migration, DOM apply, live OS watcher, reset visibility, and gallery keyboard index helper. `public/css/themes.css` holds matching `html.dark/light[data-theme-preset="<id>"]` token blocks and gallery styles; `tests/property/theme-manager.test.ts` enforces token parity and AA contrast.

### 6.4 TorrentModal → bottom sheet on phones

- Opens as a **bottom sheet** (~90dvh, drag handle, scroll-snap snap points, swipe-down/backdrop/Escape to close, keyboard-aware) over the detail page; header "Torrents — <Title>", prefilled editable input (movie: `Title Year`; TV: `Title S01N` + season selector), auto-runs search on open.
- States: searching (skeleton rows + "up to 15s"), results list (filename, size, 🟢 seeders / 🔴 leechers, source site, **Download** button per row with busy → "Sent ✓"), no matches after filtering, partial results notice, qBittorrent unreachable, not configured → link to `/settings`, no plugins → link to `/torrents`.
- Escape/backdrop close, body scroll lock, `overscroll-behavior: contain`, focus trap + restore.

### 6.5 PWA

- `public/manifest.webmanifest`: `id: "/"`, name "Pandora", short name, `display: "standalone"`, `display_override: ["standalone", "minimal-ui"]`, `start_url: /`, `scope: /`, theme/background `#0b0d12`, icons `any` 192/512 + `maskable` 512, shortcuts (Search, Torrents), `categories: ["entertainment"]`, apple-touch-icon, generated once by `scripts/gen-icons.ts` (pure Bun-safe raster generation or committed PNGs).
- `index.html` head: `viewport-fit=cover`, `theme-color`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style="default"`, `apple-mobile-web-app-title="Pandora"`, `mobile-web-app-capable`.
- **Hand-written `public/sw.js`** (no Workbox): versioned cache; precache shell (`/`, CSS, JS modules, manifest, icons, offline fallback). Runtime: `/vendor/` + static → cache-first; `image.tmdb.org` → cache-first with expiry cap (LRU trim, ~300 entries); `/api/tmdb/*` → network-first with 5 s timeout and cached fallback; `/api/qbt/*`, `/api/settings*`, and `/api/watchlist*` → network-only, never cached. `navigationFallback` → cached `index.html`. `skipWaiting` + update-available toast.
- Offline banner when `navigator.onLine === false`; install button on `beforeinstallprompt`; native-looking offline empty state with Retry.
- **Installability needs HTTPS or localhost.** On Homedroid LAN (`http://<phone-ip>:<port>`) the app works in the browser but the service worker/install prompt only work over **HTTPS** (Homedroid Domains / Cloudflare Tunnel / Tailscale HTTPS) or on `localhost` on the machine itself. README documents this.

---

## 7. Mobile-first, native-feel design (v1 is built for the phone first)

**Principle:** every screen is designed, built, and verified at phone size first (360–430 CSS px portrait, thumb reach, one-hand use). The goal is **"feels like a native app"**, not "responsive website": no browser-chrome habits (hover menus, tiny links, desktop sidebars, page reloads). Desktop/tablet (≥768 px) is a **progressive enhancement** layered on after the mobile app is solid — wider poster grid, optional side rail, never the starting point.

### 7.1 Research — what makes a vanilla PWA feel native in 2026

Sources (checked 2026-12-25): progressivewebapps.com `design`, `design/app-like-ux`, `platforms/ios-safari`, `manifest/display-modes`; Chrome *Modern Web Guidance* (`form-factor-adaptation`, `natural-interactions`); `web.dev` manifest guide; OpenPWA iOS safe-area measurements; WebKit bugs 325807 / 317153; WP-DX View Transitions support (Chrome 126+, Safari 18.2+, Firefox 162+ — Dec 2026). Full notes and links: **[`RESEARCH.md` §5](./RESEARCH.md#5-mobile-first-native-feel-pwa-2026-research)**.

| Concern | Best practice | Our implementation |
|---|---|---|
| Navigation | Bottom tab bar on phones (iOS + Android convention), 3–5 items, thumb zone | Fixed 5-tab bottom bar: **Movies · TV · Search · Torrents · Settings** |
| Chrome | Native-style header: large title that collapses to compact bar on scroll | `app-header` component, CSS scroll-driven animation where supported + tiny scroll listener fallback |
| Viewport | `viewport-fit=cover`, `env(safe-area-inset-*)`, dynamic `dvh` units | Meta tag + safe-area padding on header, tab bar, sheets, sticky CTA; `100dvh` with `100vh` fallback |
| Display | Standalone PWA window, no URL bar; tint status bar with `theme-color` | `display: standalone`, dark `#0b0d12` theme, solid top band fallback in standalone (iOS 26/27 blur/status-bar quirks; `black-translucent` is deprecated by WebKit) |
| Touch | Targets ≥ **44×44 px**, `touch-action: manipulation`, custom `:active` press states (scale/opacity), no stray tap highlight | Applied globally; `-webkit-tap-highlight-color: transparent` only where we draw our own pressed state |
| Inputs | Font size ≥ **16 px** on phones (stops iOS focus zoom), right keyboard hints | Search inputs 16 px, `enterkeyhint="search"`, `inputmode`, `autocomplete` |
| Scrolling | Native momentum + CSS `scroll-snap` for horizontal rows — no JS touch listeners | Filter chip rows and cast/posters carousels: `overflow-x: auto; scroll-snap-type: x proximity`; inner scrollers `overscroll-behavior: contain`; no accidental page pull-to-refresh inside sheets |
| Sheets / modals | Bottom sheet with drag handle, snap points, swipe-to-dismiss; full-height on phones | Torrent search + Discover filters are **bottom sheets** (`<dialog>` + CSS scroll-snap / pointer drag on handle, backdrop tap, Escape, focus trap) instead of centered desktop dialogs |
| Screen transitions | Native push/pop feel | View Transitions API (`document.startViewTransition`) for route changes + shared-element poster → detail hero; graceful instant fallback; disabled under `prefers-reduced-motion` |
| Motion | Brief (200–300 ms), directional (forward slides in from right, back from left), spring-like easing | `transitions.js` + CSS custom properties; press scale 0.97; all gated on `prefers-reduced-motion: reduce` |
| Haptics | Light vibration on key actions (Android Chrome only; iOS ignores) | `navigator.vibrate(8)` feature-detected on download tap / tab switch |
| Perceived speed | Skeletons matching final layout, image aspect-ratio boxes, prefetch on press | Skeleton poster grid, `aspect-ratio: 2/3`, `loading="lazy" decoding="async"`, preload detail on `pointerdown`, in-memory filter cache for instant back |
| Typography / chrome | System font stack (SF Pro on iOS, Roboto on Android), hairline borders, translucent blurred bars | `-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, "Segoe UI", sans-serif`; `backdrop-filter: blur(20px) saturate(180%)` bars with opaque fallback; 8-pt spacing scale |
| Theme | Follow system dark/light, dark default (cinema app) | `prefers-color-scheme` + manual override in Settings; Basecoat CSS variables drive colors |

### 7.2 Role of Basecoat (shadcn) + our native components

Basecoat supplies the **shadcn/ui look, tokens, and accessible primitives** (`button`, `input`, `label`, `badge`, `card`, `select`, `switch`, `skeleton`, `spinner`, `progress`, `toast`, `empty`, `dialog`), but its default layouts are desktop-shaped. The native-feel layer is **our own small vanilla-JS components** (`public/js/components/`):

- `tab-bar.js` — fixed bottom nav with active tint, safe-area inset, Lucide 24 px icons, 10 px labels, hidden on detail pages that show a sticky CTA.
- `app-header.js` — large-title header (34 px bold) collapsing to a 44 px blurred compact bar; optional back chevron; right-side action slot.
- `bottom-sheet.js` — reusable native-feeling sheet: `<dialog>`-backed, drag handle, scroll-snap snap points (half/full), swipe-down dismiss, keyboard-aware via `visualViewport`, focus restore.
- `segmented.js` — iOS-style segmented control for Movies/TV and torrent filters.
- `chip-scroller.js` — horizontal scroll-snap chip row (filters, genres, seasons).
- `poster-card.js` — 2:3 rounded poster, title 2-line clamp, rating/year meta, pressed state, shared `view-transition-name`.
- `bookmark-button.js` — reusable 44×44 detail bookmark toggle with `aria-pressed`, `aria-busy`, dynamic add/remove/pending labels, inline Lucide icons, haptic hook.
- `transitions.js` — `startViewTransition` wrapper with direction (push/pop) and reduced-motion fallback.
- `haptics.js`, `toast.js`, `skeleton.js`.

### 7.3 Mobile screen specs (build order = this order)

1. **App shell** — safe-area top, large-title header slot, scrollable `<main>`, fixed 5-tab bottom bar (blur + `env(safe-area-inset-bottom)`), body padding so content never hides behind the bar; offline banner slides below header.
2. **Movies & TV** — large title; `segmented` or chip row for Trending/Popular/Top Rated/Now Playing/Upcoming/Discover; Discover = bottom sheet (genre chips, year, min rating, sort, Apply/Reset); **2-column poster grid** with 12 px gutter, infinite scroll with skeleton cards; filter change resets list inside a view transition.
3. **Search** — autofocused search field in the header, Movies/TV segmented control, recent searches (localStorage chips), debounced search, same poster grid + infinite scroll.
4. **Detail (movie / TV)** — full-bleed backdrop with gradient over the status area, poster + title + meta chips, expandable overview, horizontal cast scroller, TV season chip scroller; **sticky bottom CTA "Find Torrents"** above the safe area (replaces tab bar on this screen); circular blurred back button.
5. **Torrent bottom sheet** — opens at ~90dvh with drag handle; header "Torrents — <Title>"; prefilled editable `Title Year` (movie) / `Title S01N` + season selector (TV); auto-search on open; sticky search field; results as touch rows (filename 2-line clamp, size + 🟢 seeders + site badges, full-width **Download** button → busy → "Sent ✓"); all error/empty states sized for the sheet.
6. **Torrents** — large title; 2 speed stat cards (download/upload, plus free space if available); segmented filter (All/Downloading/Seeding/Completed/Stopped); torrent cards with progress bar, state, size, seeds/peers, speed, ETA and 44 px pause/resume buttons; refresh button and 3 s polling while visible; plugin diagnostics card + install-plugin helper.
7. **Settings** — iOS-style grouped inset cards: TMDB credential, qBittorrent URL + API key + collapsible username/password, full-width **Test** buttons with inline diagnostics, **Save** sticky at bottom, source badges, theme override; toasts for success/errors.
8. **Watchlist** — detail-page 44×44 bookmark toggle beside the sticky Find Torrents CTA; `/watchlist` page with fresh load, newest-first 2-column poster grid, All/Movies/TV segmented filter, sibling 44×44 remove button, empty state (Movies/TV links), error state with Retry; header Watchlist action on Movies/TV/Search; five bottom tabs unchanged. Verified across 390/360/430/768/1280 px.
9. **Tablet / desktop enhancement (last)** — ≥768 px: 3–5 column poster grid, optional left rail replacing the bottom bar, centered content max-width; no separate design.

### 7.4 PWA manifest & platform notes

- Manifest: `id: "/"`, `display: "standalone"`, `display_override: ["standalone", "minimal-ui"]`, `orientation: "portrait-primary"` optional (we leave unlockable), `theme_color`/`background_color: "#0b0d12"` (install metadata stays static even though runtime `<meta name="theme-color">` follows the active preset/mode), icons `any` 192/512 + `maskable` 512, `shortcuts` for Search and Torrents, `categories: ["entertainment"]`.
- iOS meta: `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style="default"`, `apple-mobile-web-app-title="Pandora"`, `mobile-web-app-capable`, `theme-color`; full-bleed only via `viewport-fit=cover` + safe-area padding (not translucent status bar).
- `sw.js` precaches the app shell + fonts (none — system fonts) and caches TMDB images; offline screen is a native-looking empty state with Retry.
- **Installability requires HTTPS or localhost**: on Homedroid LAN HTTP the app still works, but install prompt/SW need Homedroid Domains / Cloudflare Tunnel / Tailscale HTTPS — README note stays.

---

## 8. Homedroid deployment setup

The deploy playbook lives in **`docs/deploy.md`** (one-time setup, deploy steps, the mandatory service-worker version bump on every deploy, first-run on the phone, post-deploy verification, phone SSH access). Summary:

1. **Push the repo to GitHub** (public, or private with a deploy token in Homedroid's Git access section).
2. Homedroid dashboard → **Deployments → New deployment → From Git**:
   - **Name:** `pandora` (deployment id `pandora`, lives in `/srv/pandora`)
   - **Port:** `8790` (confirmed; 8081 is qBittorrent, 8800 is the dashboard)
   - **Repository URL:** `https://github.com/<you>/pandora-homedroid`, **Branch:** `main`
   - **Runtime:** `auto` (detected as **Bun** via committed `bun.lock`) or force `bun`
   - **Build command:** `bun run build` (copies Basecoat assets from `node_modules` into `public/vendor`)
   - **Start command:** `bun run start` → `bun server/index.ts` (listens on `$PORT`/`$HOST`)
   - **Environment (optional):** `QBT_URL=http://127.0.0.1:8081`, `QBT_USERNAME=admin`, `QBT_PASSWORD=<module-card password>`, `TMDB_API_KEY=<key>` — or leave empty and use the in-app Settings panel (persisted outside the checkout).
3. **`.homedroid/pipeline.json`** (committed): the `test` step runs `bun test` (offline unit/property tests with stubbed fetch) before each new version starts. A failing step stops the deploy and keeps the old version running.
4. **Redeploys:** auto-deploy polls the branch every 5 minutes; "Redeploy" button in the dashboard; optional deploy hook from CI (`POST /hooks/deploy/pandora?wait=1` with `Authorization: Bearer <token>`) or GitHub webhook (needs public reachability).
5. **Homedroid qBittorrent module prerequisites** (documented in README + surfaced in the app's qBittorrent diagnostics):
   - Install and start the **qBittorrent** module; open its card → copy the generated Web UI password; set `QBT_USERNAME=admin` + that password in Settings (or deployment env).
   - The qBittorrent **Search** engine needs **Python** on the phone and at least one **search plugin** installed (qBittorrent Web UI → Search → Search plugins, or the plugin-URL install helper on our `/torrents` page). Without them the modal shows an actionable message instead of an empty list.
   - `WebUI\LocalHostAuth=true` in Homedroid means credentials are required even from `127.0.0.1` — the backend always authenticates.
6. **Access:** the deployment is served at `http://<phone-ip>:8790` on the LAN; add a Homedroid verified domain / tunnel / Tailscale HTTPS when HTTPS is wanted (required for PWA install on other devices).

---

## 9. Project structure

```
pandora-homedroid/
├── README.md  AGENTS.md        ← project readme + coding-agent guide
├── docs/  PLAN.md  RESEARCH.md  requirements.md  design.md  tasks.md   ← spec + kiro-wf queue
├── package.json               ← scripts: dev, build, start, test, typecheck
├── bun.lock                   ← committed so Homedroid detects Bun
├── tsconfig.json              ← backend typecheck
├── .homedroid/pipeline.json   ← bun test before start
├── .kiro/specs/watchlist/     ← requirements.md, design.md, tasks.md (watchlist spec)
├── .gitignore                 ← node_modules, data/, .DS_Store
├── public/                    ← served as-is, no bundler
│   ├── index.html             ← shell: nav + <main id="app"> + Basecoat scripts
│   ├── manifest.webmanifest   sw.js   offline.html
│   ├── icons/                 ← 192, 512, maskable-512, apple-touch-icon
│   ├── css/app.css            ← mobile-first layout + safe areas + native motion + base theme tokens
│   ├── css/themes.css         ← 10 OTT preset token blocks (dark/light) + gallery styles
│   ├── vendor/basecoat/       ← copied at build: basecoat.cdn.min.css, js/all.min.js
│   └── js/
│       ├── app.js  router.js  api.js  format.js  icons.js  haptics.js  watchlist.js  themes.js
│       ├── list.js            ← infinite scroll controller
│       ├── components/  app-shell.js  tab-bar.js  app-header.js  bottom-sheet.js
│       │                segmented.js  chip-scroller.js  poster-card.js  poster-grid.js
│       │                bookmark-button.js  transitions.js  torrent-sheet.js  toast.js  skeleton.js
│       └── pages/  movies.js  tv.js  search.js  movie-detail.js  tv-detail.js  watchlist.js  torrents.js  settings.js
├── server/                    ← Bun backend (TypeScript)
│   ├── index.ts               ← Bun.serve, static + SPA fallback
│   ├── routes/  tmdb.ts  qbt.ts  settings.ts  watchlist.ts
│   └── lib/  tmdb.ts  qbt.ts  settings.ts  watchlist.ts  match.ts  cache.ts  errors.ts  http.ts
├── tests/property/            ← fast-check property tests (CP# + R#) including watchlist.test.ts (CP27–CP32) and theme-manager.test.ts (CP67–CP73)
└── scripts/  build.ts (vendor Basecoat)  gen-icons.ts
```

---

## 10. Implementation steps

1. **Scaffold** — `package.json` (`basecoat-css` dep; scripts), `bun.lock`, tsconfig, `.homedroid/pipeline.json`, `scripts/build.ts` (copy vendor assets), Bun server skeleton with `/api/health` + static serving + SPA fallback + startup log of `PORT`/`HOST`. ✅ `bun run build && bun run start` serves index and health.
2. **Settings** — settings lib (path resolution, env fallback, 0600 save, mask, source), routes, TMDB/qbt test calls, unit tests. ✅ Round-trip, masking, env fallback tests pass.
3. **TMDB backend** — allowlisted proxy, normalization, TTL cache, error mapping, bounded transient retry with backoff/`Retry-After` and CloudFront-403 classification; unit tests with stubbed fetch. ✅ All filter keys covered, v3 key vs v4 token auto-detect tested, CP33 retry/exhaustion/non-retryable cases pass.
4. **qBittorrent backend** — auth (API key + cookie login + 403 retry), search lifecycle with cleanup, `match.ts` filter/rank, download with fallback, torrent list/pause/resume/plugins/install-plugin; unit tests with stubbed fetch. ✅ Match tests cover accents, punctuation, year/season boost, false-positive rejection; job cleanup asserted.
5. **Mobile shell + Basecoat (phone first)** — `index.html` with mobile meta, CSS (system fonts, safe areas, `100dvh`, press states), router with View Transitions, app shell = large-title header + 5-tab bottom bar, native components (`tab-bar`, `app-header`, `bottom-sheet`, `segmented`, `chip-scroller`, `poster-card`, `transitions`, `haptics`), theme, offline banner, manifest + icons + `sw.js`. Built and checked at **390×844** before anything else. ✅ Shell navigates between all routes without reload, tab bar respects home indicator, SW registers on localhost.
6. **Browse pages (mobile)** — infinite list controller, 2-column poster grid, Movies + TV pages with every filter chip row + Discover **bottom sheet**, Search page with recent searches. ✅ At 390×844 infinite scroll loads pages 1→2→3, stops at end, resets on filter change; filter chips scroll-snap natively.
7. **Detail pages + Torrent bottom sheet (mobile)** — full-bleed backdrop, sticky "Find Torrents" CTA, metadata, seasons, cast scroller; sheet opens with drag handle, prefilled search, results list, download button states, all error/empty states; shared-element poster → detail transition. ✅ Against mock qBittorrent stub every sheet state renders; swipe-down/backdrop/Escape close works.
8. **Torrents + Settings pages (mobile)** — page tabs (Torrents / Plugins): live torrent cards (3 s polling; 4.x `paused*` and 5.x `stopped*` states both classify, label and pause/resume correctly), speed stat cards, segmented filter, pause/resume 44 px buttons; the Plugins tab holds the plugin diagnostics/install helper; grouped-card settings with Test/Save/Clear (Test saves pending changes first, R8.3) and source badges. ✅ Against stubs, torrent states/plugins/speeds render, the plugin card shows the qBittorrent version, and Settings shows source badges without exposing stored secrets.
9. **Tablet/desktop enhancement + polish** — ≥768 px poster grid / optional rail; skeletons, toasts, reduced-motion, a11y focus checks; `bun test`, `tsc --noEmit`, production run on `PORT=8790`; real Chrome: mobile emulation first (360×800, 390×844, 430×932), then tablet/desktop (768, 1280); live-API check when keys are entered. ✅ 143 tests pass; 3/4/5-column grid at 768/1024/1280, 84 px left rail replacing the bottom bar, centered 1120 px content (780 px Settings), zero console errors at all five widths, 44 px targets and 16 px inputs enforced, sheets drag/Escape close, reduced-motion + View Transitions fallback + offline reload verified; `PORT=8790 bun run start` serves `/`, `/api/health`, SPA fallback, static assets and 404/503 JSON errors.
10. **README + deployment doc** — local dev, Homedroid deployment settings (port, env, pipeline, hooks), qBittorrent module setup (credentials, Python + search plugins), HTTPS/PWA-install note, mobile/native design notes. ✅ README, AGENTS, design/requirements and tasks synced with shipped files/commands/API; deploy notes cover port 8790, Bun 1.3.0, `bun.lock` detection, pipeline, env vars, hooks/webhooks, qBittorrent module (`admin` password, Python + plugins, `LocalHostAuth=true`) and HTTPS install; screenshots in `docs/screenshots/`. Also fixed `public/sw.js` `APP_SHELL` to precache every JS module (v2) with a regression test (`tests/property/pwa.test.ts`).
11. **Watchlist feature** (`.kiro/specs/watchlist/`) — `server/lib/watchlist.ts` + `server/routes/watchlist.ts` (`GET/PUT/DELETE /api/watchlist*`, storage at `$PANDORA_DATA_DIR/watchlist.json` else `~/.config/pandora-homedroid/watchlist.json`), `public/js/watchlist.js` helpers/reducer, `public/js/pages/watchlist.js` page and `/watchlist` route, `public/js/components/bookmark-button.js` + detail-page toggle, header Watchlist action on Movies/TV/Search (five bottom tabs unchanged), service worker precache updates (`pandora-v9`) with `/api/watchlist*` network-only. ✅ 188 tests across 11 files pass (CP27–CP32 + regressions); real Chrome verification at 390×844, 360×800, 430×932, 768, 1280: add/remove movie+TV, optimistic pending + rollback/toasts, filters, remove-to-empty, error/Retry, reload and server-restart persistence, 44×44 targets, reduced motion, network-only SW, zero console errors on normal flows; docs synced.
12. **Native UX polish** (`.kiro/specs/native-ux-polish/`) — pure helpers in `public/js/ux.js` (`classifyNavDirection`, `planTabTap`, `createBoundedCache`, `parseSearchParams`/`serializeSearchParams`, `resolveSheetDrag`, `reconcileTorrentKeys`, `isSettingsDirty`, `shouldShowInstallBanner`, `enqueueToastState`), immersive detail pages with single back control + compact blurred scroll bar, `pointerdown` detail prefetch, active-only poster `view-transition-name`, `fade` peer transitions, active-tab re-tap scroll-to-top/pop-to-root, bounded LRU browse cache, Search URL sync + clear button, header/body-top sheet drag + flick-to-dismiss + exit animation + calm focus, in-place Torrents reconciliation + stale-poll banner + dot indicators + `tabular-nums`, optimistic Watchlist remove with Undo toast, dirty-aware Settings save bar + typed-secret visibility toggle, single-line install banner with 7-day `localStorage` cooldown, capped swipeable toasts above detail CTA, `user-select: none` on chrome, and `public/sw.js` `pandora-v12` precaching `/js/ux.js`. ✅ `bun test`, `tsc --noEmit`, JS syntax checks, `bun run build`, and `ego-browser` checks verified (CP34–CP42 + regressions).
13. **Torrents control, richer discovery & smart fallback** (`.kiro/specs/torrents-discovery-controls/`) — qBittorrent delete (`deleteFiles` default `false`), Pause/Resume All, Turtle Mode, files list & priority toggles, direct magnet/URL add; Find Torrents quality/size/sort pills & single-shot smart plugin fallback; `episode`-aware matching (`S01E03`); trailer bottom sheet, IMDb/TMDB links, `"More Like This"` recommendations, TV episode picker, `/person/:id` filmography, watch providers + Settings `watchRegion`, `/collection/:id` franchise view, Power Discover filters (`with_runtime.lte`, `with_original_language`, `without_genres`, `with_watch_providers`, `watch_region`), `"Surprise Me"` quick picker, `/calendar` Watchlist release calendar, and `public/sw.js` `pandora-v14`. ✅ CP43–CP57 + regressions verified.
14. **Theme manager** (`.kiro/specs/theme-manager/`) — 10 OTT-inspired presets with dual dark/light WCAG-AA palettes in `public/js/themes.js` + `public/css/themes.css`, zero-flash pre-paint bootstrap and `<meta name="theme-color">` sync in `public/index.html`, live OS color-scheme watcher in `public/js/app.js`, Settings Appearance mode toggle + accessible preset gallery + Reset to default, and `public/sw.js` `pandora-v16` precaching `/js/themes.js` + `/css/themes.css`. ✅ CP67–CP73 + regressions, browser checks at 360/390/430/768/1280 verified.

---

## 11. Verification plan

- **Unit (`bun test`)**: `match.ts` filter/rank; settings path/env fallback/masking/persistence; TMDB client (auth choice, filter map, param allowlist); qbt client (API-key header, cookie name capture, 403 re-login, poll→stop→delete cleanup, download fallback, 409/no-plugin errors, `engineName` plugin resolution). Injected `fetch` stubs — no live credentials needed.
- **Typecheck**: `bunx tsc --noEmit` for `server/` and `scripts/` (frontend is plain JS, no build).
- **Static checks**: `node --check` / `bun build --no-bundle` syntax check on every `public/js/*.js`; assert `public/vendor/basecoat` assets exist after `bun run build`.
- **Mobile browser first (Interceptor, real Chrome, device emulation)**: primary check at **390×844 (iPhone 14-class)**, **360×800 (small Android)** and **430×932 (large phone)** with touch emulation: verify bottom tab bar in thumb reach and safe-area padded, large-title collapse, filter chip scroll-snap, Discover bottom sheet drag/snap/dismiss, 2-column poster grid, shared-element poster → detail transition, torrent bottom sheet prefill + download states, torrents pause/resume, settings save; every interactive target measured ≥ 44×44 px by an in-page script; search input font ≥ 16 px; zero console errors; screenshots captured per screen.
- **Tablet/desktop enhancement**: 768 px and 1280 px screenshots show the widened grid / optional rail with no layout breakage; desktop is verified after mobile passes.
- **Native-feel checks**: `display-mode: standalone` manifest fields valid; `prefers-reduced-motion: reduce` disables view transitions/press animations; offline reload shows cached shell + offline empty state; View Transitions API absence (forced fallback) still navigates instantly without errors.
- **Live check (yours, optional)**: after entering real TMDB key + qBittorrent credentials, Test buttons and one real search/download confirm against live services; a Homedroid deploy is verified once the repo is pushed and the deployment build log shows the pipeline passing.

---

## 12. Risks / gotchas

- **Homedroid wipes `/srv/<id>` on redeploy** (`git reset --hard && git clean -fdx`) → settings live in `~/.config/pandora-homedroid/settings.json` or env vars, and the watchlist lives in `~/.config/pandora-homedroid/watchlist.json` (both `0600`, directory `0700`); never in the repo folder. The watchlist API is network-only in the service worker so saved state is never stale from cache.
- **Homedroid pins Bun 1.3.0** (musl): avoid post-1.3 APIs; test with Bun 1.4 locally (superset) and keep the code to long-stable `Bun.serve`/`Bun.file`/`fetch`.
- **qBittorrent search needs Python + plugins** on the phone; the module does not ship them. App shows diagnostics and a plugin-URL install helper rather than a dead search.
- **qBittorrent < 5.2 has no API keys** → username/password is the primary path on Homedroid; API key supported when available.
- **`search/downloadTorrent` is POST-only on ≥ 5.3** and absent on < 5.0 → always POST, fall back to `torrents/add`.
- **TMDB 500-page cap + rate limits** → stop-at-end, server TTL cache.
- **Search latency** 10–20 s → 15 s cap with partial results.
- **PWA install needs HTTPS/localhost**; LAN HTTP works without service worker.
- **iOS standalone status-bar quirks (iOS 26/27)** — `black-translucent` is deprecated and modern iOS draws an opaque band; we use `status-bar-style="default"` + `theme-color` + safe-area padding and never rely on drawing under the status bar.
- **`100dvh` in installed iOS apps** can differ from `window.innerHeight`; layout uses a `100vh` fallback/standalone override and safe-area padding rather than assuming `dvh` matches the visual viewport.
- **View Transitions support** is Chrome 126+, Safari 18.2+, Firefox 162+ (Dec 2026); older browsers get instant navigation — no feature is allowed to depend on the transition.
- **Basecoat is desktop-shaped by default** — native mobile components (tab bar, large-title header, bottom sheet, segmented control) are ours; Basecoat is used for tokens and form/feedback primitives, not for mobile layout.

---

## 13. Defaults I'll use unless you say otherwise

- Vanilla JS ES modules for the frontend (no React, no bundler); Basecoat 1.5.2 vendored from npm as the shadcn-style UI layer; backend TypeScript on Bun with zero runtime deps besides Basecoat's CSS/JS assets.
- **Mobile screen layout built and verified first** (360–430 px portrait), designed to feel as native as possible: bottom tab bar, large-title collapsing header, bottom sheets with drag, safe-area-aware, system fonts, 44 px touch targets, View Transitions with fallback; tablet/desktop layered on last.
- Settings persisted outside the deployment folder (`~/.config/pandora-homedroid/settings.json`) with deployment-env fallback; keys never returned to the browser.
- TV torrent search prefills `Title S01` with a season dropdown; movies prefill `Title Year`.
- Homedroid port `8790` (confirmed), runtime auto → Bun, build `bun run build`, start `bun run start`, `.homedroid/pipeline.json` running `bun test`.
- No app-level login (personal local app).
