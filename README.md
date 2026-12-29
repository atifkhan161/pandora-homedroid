# Pandora HomeDroid

A basic installable PWA that browses **movies and TV shows** from TMDB, searches torrents through **qBittorrent's search engine**, and sends results to qBittorrent for download. Built **mobile-screen-first with a native-app feel** using **vanilla JavaScript + Basecoat** (the shadcn/ui look for plain HTML) and deployed with **Homedroid's deployment engine** on an Android phone.

> **Status:** All 10 original tasks complete plus **Watchlist** ([`.kiro/specs/watchlist/`](./.kiro/specs/watchlist/tasks.md)), **Native UX Polish** ([`.kiro/specs/native-ux-polish/`](./.kiro/specs/native-ux-polish/tasks.md)), and **Torrents Control, Richer Discovery & Smart Fallback** ([`.kiro/specs/torrents-discovery-controls/`](./.kiro/specs/torrents-discovery-controls/tasks.md)). The original plan, research, testable contract and task queue are in [`docs/`](./docs): [`PLAN.md`](./docs/PLAN.md), [`RESEARCH.md`](./docs/RESEARCH.md), [`requirements.md`](./docs/requirements.md), [`design.md`](./docs/design.md), and [`tasks.md`](./docs/tasks.md).

## Features

- **Movies & TV sections** with TMDB list filters and infinite scroll:
  - Movies: Trending (day/week), Popular, Top Rated, Now Playing, Upcoming, Discover (genre, year, min rating, sort).
  - TV: Trending (day/week), Popular, Top Rated, On The Air, Airing Today, Discover (genre, first-air year, min rating, sort).
- **Search** movies and TV shows via TMDB.
- **Detail pages** with backdrop, poster, metadata, genres, cast (clickable to `/person/:id` filmography), **Watch Trailer** bottom sheet (lazy YouTube embed), IMDb/TMDB external links, **Where to Watch** region providers, **Movie Collection** link (`/collection/:id`), **"More Like This"** recommendations carousel, and TV season/episode picker (per-episode **Find** prefilling `Title S01E03`).
- **Surprise Me & Release Calendar**: one-tap random picker on Browse and `/watchlist`, plus `/calendar` (from Watchlist header) showing upcoming movie releases and next TV episode air dates for saved titles.
- **Watchlist**: bookmark/unbookmark any movie or TV show from its detail page (optimistic toggle with pending, rollback and toast feedback); manage saved titles on `/watchlist` (newest first, All/Movies/TV filter, tap a poster to open detail, sibling remove button, empty/error/Retry states). Persisted server-side in `watchlist.json` outside the repo checkout; reached from the header Watchlist action on Movies/TV/Search without changing the five-tab bottom bar.
- **Find Torrents** bottom sheet: prefilled with `Title Year` (movies) or `Title S01N` (TV), runs a qBittorrent search, filters results server-side by title, ranks by year/season match and seeders, and downloads with one tap.
- **Torrents page**: Torrents / Plugins tabs — live torrent list (polls every 3 s while visible), **Add** magnet/URL sheet, **Pause All / Resume All**, **Turtle Mode** speed-limit toggle, torrent detail sheet (metadata, copy magnet, file download/skip priority toggles, delete with confirmation + optional `"Also delete downloaded files"`), download/upload speeds, progress, state filter, pause/resume on the Torrents tab; plugin diagnostics and search-plugin install helper on the Plugins tab. Handles both qBittorrent 4.x (`pausedDL`/`pausedUP`) and 5.x (`stoppedDL`/`stoppedUP`) state names.
- **Find Torrents sheet**: plugin pills scope the search to a single qBittorrent search plugin (All plugins + one pill per enabled plugin; **YTS is the default when installed**), client-side quality (`4K`/`1080p`/`720p`), max-size (`≤ 2/5/10 GB`), and sort (`Seeders`/`Size`) filters, plus smart single-shot `"Search all plugins"` fallback (one-tap button + optional persisted auto-fallback toggle).
- **Settings panel**: TMDB credential (v3 key or v4 token), qBittorrent URL + API key or username/password, connection tests with inline diagnostics, masked source badges (`Saved` / `Environment` / `Not set`), dark/light theme override; secrets stay on the server.
- **Native-feeling mobile PWA**: bottom tab bar (with active-tab scroll-to-top / pop-to-root), large-title collapsing header, immersive full-bleed detail pages (single floating back button cross-fading to a compact blurred title bar on scroll), peer fade vs hierarchical push/pop View Transitions, bounded LRU browse cache for instant Back + scroll restore, Search URL sync with clear button, drag/flick bottom sheets with slide-down exit and calm focus, in-place Torrents reconciliation with stale-poll fallback and semantic dot indicators, optimistic Watchlist removal with Undo toast, dirty-aware Settings save bar with secret visibility toggles, single-line install banner with cooldown TTL, capped swipeable toasts, safe-area aware, system fonts, 44 px touch targets, 16 px inputs, offline app shell, hand-written service worker (`pandora-v14`).
- **Tablet/desktop enhancement** (≥ 768 px): left rail replaces the bottom tab bar, 3/4/5-column poster grid at 768/1024/1280 px, 1120 px centered content (780 px Settings column); detail pages hide the rail and center full-width content.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Vanilla JS ES modules, no framework, no bundler |
| UI | Basecoat CSS 1.5.2 (shadcn/ui look, vendored from `node_modules` into `public/vendor/basecoat/`) + small custom native-feel components |
| Backend | TypeScript on Bun 1.3.0-compatible APIs (zero runtime deps) |
| Persistence | `~/.config/pandora-homedroid/settings.json` (0600), `watchlist.json` (0600), or env vars; overridable via `PANDORA_DATA_DIR` |
| Deployment | Homedroid Git deployment, Bun runtime, port `8790` |

## Documentation

- [`docs/PLAN.md`](./docs/PLAN.md) — full implementation plan: scope, verified API facts, architecture, routes, mobile design, deployment setup, steps, verification.
- [`docs/RESEARCH.md`](./docs/RESEARCH.md) — research notes and sources (Homedroid, TMDB, qBittorrent, Basecoat, mobile PWA practices).
- [`docs/requirements.md`](./docs/requirements.md) — acceptance criteria in EARS notation (`R1.1`…`R10.1`).
- [`docs/design.md`](./docs/design.md) — architecture, module interfaces, error handling, and correctness properties (`CP1`…`CP22`) with test mapping.
- [`docs/tasks.md`](./docs/tasks.md) — ordered implementation task queue for the kiro-wf TDD workflow.
- [`AGENTS.md`](./AGENTS.md) — guide for coding agents working on this repo.

## Getting started (local development)

Requires [Bun](https://bun.sh) 1.3+.

```bash
git clone <your-repo-url> pandora-homedroid
cd pandora-homedroid
bun install
bun run build     # refresh committed Basecoat CSS/JS in public/vendor/basecoat/
bun run dev       # http://localhost:8787
```

Then open the **Settings** page (`/settings`) and enter:

1. **TMDB credential** — a TMDB v3 API key or a v4 Read Access Token.
2. **qBittorrent URL** — e.g. `http://127.0.0.1:8081` (default) or your host.
3. **qBittorrent auth** — API key (qBittorrent ≥ 5.2) or username/password.
4. Use **Test TMDB** / **Test qBittorrent** to verify, then **Save**.

Scripts:

| Command | Description |
|---|---|
| `bun run dev` | Start the server on `127.0.0.1:8787` (same as `start`, no watcher) |
| `bun run build` | Copy Basecoat CSS/JS from `node_modules` into `public/vendor/basecoat/` (assets are committed; re-run after dependency changes) |
| `bun run start` | Start the server (`bun server/index.ts`); honors `HOST`/`PORT` |
| `bun test` | Run all tests in `tests/property/` (fast-check properties + unit/regression checks; stubbed `fetch`, no live creds) |
| `bun run typecheck` | `bunx tsc --noEmit` for `server/`, `scripts/`, `tests/` |
| `PORT=8790 bun run start` | Production-style run on the Homedroid port |

Environment variables (all optional; saved Settings values take precedence over env):

| Variable | Purpose |
|---|---|
| `HOST`, `PORT` | Listen address (defaults `127.0.0.1`, `8787`; Homedroid sets `0.0.0.0` and `8790`) |
| `PANDORA_DATA_DIR` | Directory for `settings.json` and `watchlist.json` (default `~/.config/pandora-homedroid/`; created `0700`, files `0600`) |
| `TMDB_API_KEY` | TMDB v3 API key or v4 Read Access Token |
| `QBT_URL` | qBittorrent Web UI base URL (default `http://127.0.0.1:8081`) |
| `QBT_API_KEY` | qBittorrent API key (server ≥ 5.2) |
| `QBT_USERNAME`, `QBT_PASSWORD` | qBittorrent Web UI login (`admin` + module-card password on Homedroid) |

For local runs you can also use a gitignored **`.env`** file: copy `.env.example` to `.env`, paste your keys, and restart the server — Bun loads it automatically (empty values are treated as unset; anything saved in the in-app Settings panel still wins). On a Homedroid phone use the deployment environment instead, because a redeploy wipes `.env` from the checkout.

Backend API (all same-origin under `/api/*`; the browser never calls TMDB/qBittorrent directly):

- `GET /api/health` → `{ ok: true }`
- `GET /api/settings`, `PUT /api/settings` (secrets masked; empty secret keeps, explicit clear removes), `POST /api/settings/test`
- `GET /api/tmdb/movies/:filter`, `/api/tmdb/tv/:filter`, `/api/tmdb/search`, `/api/tmdb/movie/:id`, `/api/tmdb/tv/:id`, `/api/tmdb/genres/:type`
- `POST /api/qbt/search`, `POST /api/qbt/download`, `GET /api/qbt/torrents`, `POST /api/qbt/torrents/:hash/:action`, `GET /api/qbt/plugins`, `POST /api/qbt/plugins/install`
- `GET /api/watchlist` → `{ items }` (newest first); `GET /api/watchlist/:mediaType/:id` → `{ saved, item? }`; `PUT /api/watchlist/:mediaType/:id` (detail snapshot body) → `{ item, created }`; `DELETE /api/watchlist/:mediaType/:id` → `{ removed }`. Validation errors are `400`, unknown paths `404`, unsupported methods `405`.
- Unknown `/api/*` → JSON 404; other extension-less GET paths → SPA `index.html`.

## Deploying to Homedroid

Pandora is designed for [Homedroid](https://github.com/sudiptacmd/homedroid) (`sudiptacmd/homedroid`), which runs an Alpine home server on an Android phone. See `docs/deploy.md` (the deploy playbook) and `docs/PLAN.md` §8 for full details.

1. **Push this repo to GitHub** (public, or private with a deploy token configured in Homedroid).
2. In the Homedroid dashboard, open **Deployments → New deployment → From Git**:
   - **Name:** `pandora` (lives in `/srv/pandora`)
   - **Port:** `8790`
   - **Repository URL:** your GitHub repo URL, **Branch:** `main`
   - **Runtime:** `auto` (detected as **Bun** via committed `bun.lock`) or force `bun`
   - **Build command:** `bun run build`
   - **Start command:** `bun run start`
   - **Environment (optional):** `QBT_URL`, `QBT_USERNAME`, `QBT_PASSWORD`, `QBT_API_KEY`, `TMDB_API_KEY` — or leave empty and use the in-app Settings panel.
3. **`.homedroid/pipeline.json`** (committed in the repo) runs `bun test` before each new version starts. A failing step stops the deploy and keeps the previous version running.
4. **Redeploys:** auto-deploy polls the branch every 5 minutes; redeploy from the dashboard, or use a deploy hook (`POST /hooks/deploy/pandora?wait=1` with `Authorization: Bearer <token>`) / GitHub push webhook.

### Important Homedroid notes

- **Settings and watchlist persistence:** every redeploy runs `git reset --hard` + `git clean -fdx` inside the project folder, so anything saved in the checkout would be deleted. Pandora stores settings at `~/.config/pandora-homedroid/settings.json` and the watchlist at `~/.config/pandora-homedroid/watchlist.json` (both mode `0600`, in the directory `$PANDORA_DATA_DIR` or `~/.config/pandora-homedroid/`), outside the checkout, so the watchlist survives redeploys. Deployment env vars work as a settings fallback. The watchlist page reloads fresh from the server on every visit and the service worker treats `/api/watchlist*` as network-only (never cached).
- **qBittorrent module:** Homedroid's bundled qBittorrent runs on port **8081** with Web UI user `admin` and a generated password shown on the module card (`/var/lib/qbittorrent/.homedroid-webui`). `WebUI\LocalHostAuth=true` means the backend always authenticates. Downloads go to `/media/Downloads`.
- **Search engine prerequisites:** qBittorrent's Search feature needs **Python** on the phone and installed **search plugins**, which the module does not ship by default. The app's Torrents page reports diagnostics and can install a plugin from a URL; install Python in the Homedroid Alpine environment and at least one search plugin (qBittorrent Web UI → Search → Search plugins) before searching.
- **PWA install / service worker:** requires **HTTPS or localhost**. On plain LAN HTTP (`http://<phone-ip>:8790`) the app works in the browser but is not installable; use a Homedroid verified domain, Cloudflare Tunnel, or Tailscale HTTPS for full PWA installation.
- **Deploy hooks / webhooks:** from CI call `POST /hooks/deploy/pandora?wait=1` with `Authorization: Bearer <deploy token>`; GitHub push webhook is `POST /hooks/github/<id>` with `X-Hub-Signature-256` (needs public reachability). Auto-deploy polls the branch every 5 minutes.

## Verification

Evidence from the final verification pass (local stub TMDB + stub qBittorrent, no live credentials):

- `bun test` → **188 passing, 0 failing** tests across 11 files (fast-check properties + regression checks, including `tests/property/watchlist.test.ts` for CP27–CP32 and `tests/property/pwa.test.ts` asserting the service worker precache lists every `public/js/**/*.js` module and shell asset); `bun run typecheck` clean; every `public/js/**/*.js` passes `bun build --no-bundle` syntax check; `bun run build` emits `public/vendor/basecoat/{basecoat.css,all.min.js}`.
- Real Chrome 159 (`google-chrome-stable`) at **390×844, 360×800, 430×932** (touch/mobile emulation) then **768×1024 and 1280×900** against stub TMDB + stub qBittorrent: every screen screenshotted; zero console errors and zero failed requests; no horizontal overflow; every reported interactive target ≥ 44×44 px; every input ≥ 16 px; bottom sheets drag-dismiss and Escape-close; Discover/Details/Torrents/Settings flows; settings Save persists outside the checkout and secrets never appear in the DOM; keyboard operation for tab bar and segmented controls; reduced-motion neutralizes transitions; View Transitions fallback navigates; offline reload serves the cached shell with the offline banner. (The Interceptor CLI is not installed in this environment, so real Chrome was driven over CDP with equivalent device emulation and screenshots.)
- Service worker fresh-install check: 40 shell entries precached including all page modules; navigating cold to `/settings` while offline renders the shell, offline banner and settings error state. Watchlist check: `pandora-v9-shell` precaches all 43 shell entries including `/js/watchlist.js`, `/js/pages/watchlist.js`, and `/js/components/bookmark-button.js`; `/api/watchlist*` requests reach the server and leave no cache entries.
- Watchlist browser check (real Chrome via CDP + ego-browser, local stub TMDB/watchlist failures; Interceptor CLI unavailable): empty/error/Retry states; add/remove movie + TV from detail pages with `aria-pressed`/labels/pending/rollback/toasts; `/watchlist` newest-first, All/Movies/TV filters, tile links and sibling 44×44 remove buttons, all five tabs retained, header Watchlist action (44×44) on Movies/TV/Search; reload and server-restart persistence (`0700` dir, `0600` file); reduced-motion navigation; zero console errors on normal flows at 390×844, 360×800, 430×932, 768, and 1280 px.
- Production-style run: `PORT=8790 bun run start` serves `/` and SPA routes (`/movies/popular`) as HTML, `/api/health` as `{"ok":true}`, static assets/`/sw.js`/manifest with 200, unknown `/api/*` as JSON 404, and unconfigured TMDB/qBittorrent routes as actionable 503 JSON errors.
- Live-service checks (real TMDB key, real qBittorrent credentials) and an actual Homedroid deployment are still pending credentials/host access.

## Screenshots

Captured against the local stub servers (placeholder poster art; real TMDB images replace them at runtime):

| Mobile 390×844 | |
|---|---|
| ![Movies list](docs/screenshots/mobile-movies-390.png) | ![Torrent search sheet](docs/screenshots/mobile-torrent-sheet-390.png) |
| ![Settings with inline diagnostics](docs/screenshots/mobile-settings-tested-390.png) | |

| Desktop 1280×900 | |
|---|---|
| ![Movies grid with left rail](docs/screenshots/desktop-movies-1280.png) | ![Movie detail page](docs/screenshots/desktop-detail-1280.png) |

## Security

- API keys and qBittorrent credentials are stored server-side only (`0600` file or deployment env) and are **never sent to the browser**; the Settings API returns masked hints.
- All TMDB requests go through an allowlisted backend proxy; all qBittorrent requests are made server-side (CORS and mixed-content safe).
- `GET /api/settings` reports only configuration sources (`saved` / `env` / `none`), never raw values.

## License

TBD.
