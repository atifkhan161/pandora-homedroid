# Pandora HomeDroid

A fast, installable **mobile-first PWA** that lets you browse **movies, TV shows, and cast/crew** from TMDB, manage a persistent **watchlist & release calendar**, search torrents through **qBittorrent's search engine**, and control downloads directly from your phone.

Built with **vanilla JavaScript + Basecoat CSS** (shadcn/ui look for plain HTML) and a **zero-dependency Bun/TypeScript backend**, designed to run on an Android phone with **[Homedroid](https://github.com/sudiptacmd/homedroid)**.

## Why Pandora? (Homedroid & `*arr` stacks)

[Homedroid](https://github.com/sudiptacmd/homedroid) turns a spare Android phone into a no-root, self-hosted Alpine Linux home server (with modules like Jellyfin, qBittorrent, Home Assistant, and Git deployments).

A traditional **`*arr` media stack** (Radarr + Sonarr + Prowlarr + Overseerr/Jellyseerr + qBittorrent) is powerful for automated library management, RSS monitoring, and multi-user requests — but running 4–5 always-on daemons can feel heavy on an old phone or a simple single-user setup.

**Pandora HomeDroid** is a **lightweight, single-app alternative** built around just **TMDB + qBittorrent**:

| Capability | Traditional `*arr` stack | Pandora HomeDroid |
|---|---|---|
| Memory & services | Multiple apps (Radarr, Sonarr, Prowlarr, Jellyseerr, qBittorrent) | **One** tiny Bun server + existing qBittorrent |
| Discovery UI | Jellyseerr / Overseerr | Built-in mobile-first TMDB browser (movies, TV, cast & crew) |
| Finding torrents | Prowlarr / Tracker sync + automated rules | On-demand qBittorrent search with smart filters & plugin fallback |
| Download control | Separate qBittorrent UI | Built-in Torrents tab (pause/resume, files, delete, Turtle Mode) |
| Automated RSS / renaming | Yes | No (manual, one-tap discovery and download) |

> **Note:** Pandora does **not** connect to Sonarr, Radarr, or Prowlarr APIs — it talks directly to TMDB and qBittorrent's Web UI API v2 through a secure same-origin backend proxy.

## How it works

```
Phone / Desktop Browser (Installable PWA)
        │  same-origin /api/*  (no secrets in browser)
        ▼
Pandora Backend (Bun + TypeScript, port 8790)
   ├── TMDB Proxy      ──► api.themoviedb.org (allowlisted + TTL cached)
   ├── qBittorrent API ──► http://<host>:8081 (search, download, control)
   └── Persistence     ──► ~/.config/pandora-homedroid/{settings,watchlist}.json (0600)
```

## Features

- **Movies & TV discovery** with TMDB filters and infinite scroll:
  - Movies: Trending (day/week), Popular, Top Rated, Now Playing, Upcoming, Power Discover (genres, exclude genres, year, min rating, max runtime, language, watch provider, sort).
  - TV: Trending (day/week), Popular, Top Rated, On The Air, Airing Today, Power Discover.
- **Search (Movies, TV Shows & Cast)**: 3-way segmented control (`Movies` / `TV Shows` / `Cast`) with URL sync (`?q=&type=`), recent searches stored in `localStorage`, and portrait person result cards showing department and notable titles.
- **Rich detail pages**: backdrop, poster, metadata, genres, **Watch Trailer** bottom sheet (lazy YouTube embed), IMDb/TMDB external links, **Where to Watch** region providers, **Movie Collection** link (`/collection/:id`), **"More Like This"** recommendations carousel, **TV season/episode picker** (per-episode **Find** prefilling `Title S01E03`), and **Cast strip** with a **"View all (N)"** bottom sheet when a title has more than 20 cast members.
- **Cast & crew filmographies (`/person/:id`)**: clicking any cast member or search result loads **all** movie and TV credits — both acting and crew roles — in a single TMDB request, with `Cast` / `Crew` / `All` role filter, live counts on `All` / `Movies` / `TV`, sorting (`Popularity` / `Newest` / `Oldest` / `Rating`), expandable bio, birth/death dates, and character/job/episode-count subtitles.
- **Watchlist, Surprise Me & Release Calendar**: bookmark any movie or TV show (optimistic toggle with rollback and undo toast); browse saved titles on `/watchlist` (newest first, All/Movies/TV filter, persisted outside the repo checkout); pick a random title with **Surprise Me**; and track upcoming movie releases and next TV episodes on `/calendar`.
- **Find Torrents bottom sheet**: prefilled with `Title Year` (movies) or `Title S01N` (TV) / `Title S01E03` (episode), plugin pills (defaults to **YTS** when enabled), client-side quality (`4K`/`1080p`/`720p`), max-size (`≤ 2/5/10 GB`), and sort (`Seeders`/`Size`) filters, server-side title matching and ranking, one-tap download, and smart `"Search all plugins"` fallback.
- **Full qBittorrent control (`/torrents`)**: Torrents & Plugins tabs — live polling (every 3 s while visible), **Add** magnet/URL sheet, **Pause All / Resume All**, **Turtle Mode** speed-limit toggle, torrent detail sheet (metadata, copy magnet, file priority toggles, delete with confirmation + optional `"Also delete downloaded files"`), speeds, progress, state filters (4.x `paused*` & 5.x `stopped*`), plus plugin diagnostics and URL installer.
- **Settings panel (`/settings`)**: TMDB credential (v3 API key or v4 token), qBittorrent URL + API key or username/password, inline connection tests, masked source badges (`Saved` / `Environment` / `Not set`), secret visibility toggles, and an **Appearance** card with Dark / Light / System mode plus 10 WCAG-AA OTT-inspired theme presets (Pandora Default, Netflix, Prime Video, Disney+, Max, Apple TV+, Hulu, Crunchyroll, Paramount+, Plex), each in dark and light variants, with live OS theme listening, zero-flash pre-paint bootstrap, and a Reset-to-default action. Theme prefs stay device-local (`localStorage`) and never touch `/api/settings`.
- **Native-feeling mobile PWA**: bottom tab bar (5 tabs, active-tab scroll-to-top / pop-to-root), large-title collapsing header, immersive detail pages, View Transitions, bounded LRU browse cache, drag/flick bottom sheets, safe-area insets, ≥ 44×44 px touch targets, ≥ 16 px inputs, reduced-motion support, offline app shell (`pandora-v16`).
- **Tablet & desktop layout** (≥ 768 px): left rail replaces the bottom tab bar, 3/4/5-column poster grid at 768/1024/1280 px, 2-column person search results at ≥ 768 px.

## Prerequisites

- **[Bun](https://bun.sh) 1.3+** (for local dev or Homedroid's Bun runtime).
- A free **TMDB API key (v3)** or **Read Access Token (v4)** from [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api).
- A running **qBittorrent** instance with Web UI enabled (default `http://127.0.0.1:8081`).
  - *For torrent search:* qBittorrent's search engine requires **Python** and at least one **search plugin** installed on the qBittorrent host.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Vanilla JS ES modules, no framework, no bundler |
| UI | Basecoat CSS 1.5.2 (shadcn/ui look, vendored into `public/vendor/basecoat/`) + custom mobile-first components |
| Backend | TypeScript on Bun 1.3.0-compatible APIs (zero runtime deps) |
| Persistence | `~/.config/pandora-homedroid/settings.json` (0600), `watchlist.json` (0600), or env vars (`PANDORA_DATA_DIR` override) |
| Deployment | Homedroid Git deployment, Bun runtime, port `8790` |

## Getting started (local development)

```bash
git clone https://github.com/atifkhan161/pandora-homedroid.git
cd pandora-homedroid
bun install
bun run build     # copy Basecoat CSS/JS into public/vendor/basecoat/
bun run dev       # http://localhost:8787
```

Open **Settings** (`/settings`) and configure:

1. **TMDB credential** — a TMDB v3 API key or a v4 Read Access Token.
2. **qBittorrent URL** — e.g. `http://127.0.0.1:8081` (default) or your host.
3. **qBittorrent auth** — API key (qBittorrent ≥ 5.2) or username/password.
4. Click **Test TMDB** / **Test qBittorrent** to verify, then **Save**.

### Scripts

| Command | Description |
|---|---|
| `bun run dev` | Start the server on `127.0.0.1:8787` |
| `bun run build` | Vendor Basecoat CSS/JS from `node_modules` into `public/vendor/basecoat/` |
| `bun run start` | Start the server (`bun server/index.ts`); honors `HOST`/`PORT` |
| `bun test` | Run property + unit/regression tests in `tests/property/` (stubbed `fetch`, no live creds) |
| `bun run typecheck` | `bunx tsc --noEmit` for `server/`, `scripts/`, and `tests/` |
| `PORT=8790 bun run start` | Production-style run on the Homedroid port |

### Environment variables

All optional — values saved in the in-app **Settings** panel take precedence over environment variables:

| Variable | Purpose |
|---|---|
| `HOST`, `PORT` | Listen address (defaults `127.0.0.1`, `8787`; Homedroid sets `0.0.0.0` and `8790`) |
| `PANDORA_DATA_DIR` | Directory for `settings.json` and `watchlist.json` (default `~/.config/pandora-homedroid/`; dir `0700`, files `0600`) |
| `TMDB_API_KEY` | TMDB v3 API key or v4 Read Access Token |
| `QBT_URL` | qBittorrent Web UI base URL (default `http://127.0.0.1:8081`) |
| `QBT_API_KEY` | qBittorrent API key (server ≥ 5.2) |
| `QBT_USERNAME`, `QBT_PASSWORD` | qBittorrent Web UI login (`admin` + module-card password on Homedroid) |

For local runs you can copy `.env.example` to `.env` — Bun loads it automatically. On Homedroid, use the deployment environment instead because redeploys wipe `.env` from the checkout.

### Backend API

All requests are same-origin under `/api/*`; the browser never talks to TMDB or qBittorrent directly:

- `GET /api/health` → `{ ok: true }`
- `GET /api/settings`, `PUT /api/settings` (masked secrets; empty keeps, explicit clear removes), `POST /api/settings/test`
- `GET /api/tmdb/movies/:filter`, `/api/tmdb/tv/:filter`, `/api/tmdb/search?type=movie|tv|person&query=&page=`, `/api/tmdb/movie/:id`, `/api/tmdb/tv/:id`, `/api/tmdb/person/:id`, `/api/tmdb/collection/:id`, `/api/tmdb/:type/:id/recommendations`, `/api/tmdb/:type/:id/watch-providers`, `/api/tmdb/tv/:id/season/:seasonNumber`, `/api/tmdb/genres/:type`
- `POST /api/qbt/search`, `POST /api/qbt/download`, `POST /api/qbt/add`, `GET /api/qbt/torrents`, `POST /api/qbt/torrents/all/:action`, `POST /api/qbt/torrents/:hash/:action`, `POST /api/qbt/torrents/:hash/delete`, `GET /api/qbt/torrents/:hash/files`, `POST /api/qbt/torrents/:hash/file-priority`, `POST /api/qbt/transfer/speed-mode`, `GET /api/qbt/plugins`, `POST /api/qbt/plugins/install`
- `GET /api/watchlist`, `GET /api/watchlist/:mediaType/:id`, `PUT /api/watchlist/:mediaType/:id`, `DELETE /api/watchlist/:mediaType/:id`
- Unknown `/api/*` → JSON `404`; other extension-less `GET` paths → SPA `index.html`.

## Deploying to Homedroid

Pandora is built for [Homedroid](https://github.com/sudiptacmd/homedroid) (`sudiptacmd/homedroid`). See [`docs/deploy.md`](./docs/deploy.md) and [`docs/PLAN.md`](./docs/PLAN.md) §8 for full details.

1. **Fork or push this repo to GitHub** (public, or private with a deploy token configured in Homedroid).
2. In the Homedroid dashboard, open **Deployments → New deployment → From Git**:
   - **Name:** `pandora` (lives in `/srv/pandora`)
   - **Port:** `8790`
   - **Repository URL:** your GitHub repo URL, **Branch:** `main`
   - **Runtime:** `auto` (detected as **Bun** via committed `bun.lock`) or force `bun`
   - **Build command:** `bun run build`
   - **Start command:** `bun run start`
   - **Environment (optional):** `QBT_URL`, `QBT_USERNAME`, `QBT_PASSWORD`, `QBT_API_KEY`, `TMDB_API_KEY` — or leave empty and configure inside the app's Settings page.
3. **`.homedroid/pipeline.json`** runs `bun test` before each new version starts. A failing test keeps the previous version running.
4. **Redeploys:** auto-deploy polls the branch every 5 minutes, or trigger via dashboard / deploy hook (`POST /hooks/deploy/pandora?wait=1` with `Authorization: Bearer <token>`) / GitHub push webhook.

### Important Homedroid notes

- **Settings & watchlist persistence:** redeploys run `git reset --hard` + `git clean -fdx` inside `/srv/pandora`. Pandora stores `settings.json` and `watchlist.json` outside the checkout at `~/.config/pandora-homedroid/` (or `$PANDORA_DATA_DIR`, mode `0600`), so both survive redeploys.
- **qBittorrent module:** Homedroid's bundled qBittorrent runs on port **8081** with user `admin` and a generated password shown on the module card (`/var/lib/qbittorrent/.homedroid-webui`). Downloads go to `/media/Downloads`.
- **Search engine prerequisites:** qBittorrent Search needs **Python** on the phone and installed **search plugins**, which the module does not ship by default. Install Python in Homedroid's Alpine environment and at least one plugin (from qBittorrent Web UI or Pandora's **Torrents → Plugins** tab) before searching.
- **PWA install / service worker:** requires **HTTPS or localhost**. On plain LAN HTTP (`http://<phone-ip>:8790`) the app works in the browser but cannot be installed; use a Homedroid domain, Cloudflare Tunnel, or Tailscale HTTPS for full PWA installation.

## Screenshots

Captured against local stub servers (placeholder poster art; real TMDB images load at runtime):

| Mobile 390×844 | |
|---|---|
| ![Movies list](docs/screenshots/mobile-movies-390.png) | ![Torrent search sheet](docs/screenshots/mobile-torrent-sheet-390.png) |
| ![Settings with inline diagnostics](docs/screenshots/mobile-settings-tested-390.png) | |

| Desktop 1280×900 | |
|---|---|
| ![Movies grid with left rail](docs/screenshots/desktop-movies-1280.png) | ![Movie detail page](docs/screenshots/desktop-detail-1280.png) |

## Documentation

- [`docs/PLAN.md`](./docs/PLAN.md) — architecture, routes, API facts, mobile design, and deployment setup.
- [`docs/RESEARCH.md`](./docs/RESEARCH.md) — research notes and sources (Homedroid, TMDB, qBittorrent, Basecoat, PWA practices).
- [`docs/requirements.md`](./docs/requirements.md), [`docs/design.md`](./docs/design.md), [`docs/tasks.md`](./docs/tasks.md) — original spec and task queue.
- [`.kiro/specs/`](./.kiro/specs/) — follow-up feature specs (`watchlist`, `native-ux-polish`, `torrents-discovery-controls`, `cast-support`).
- [`AGENTS.md`](./AGENTS.md) — guide for coding agents working in this repo.

## Verification

Latest automated & browser checks (stubbed TMDB and qBittorrent, zero live credentials):

- `bun test` → **262 passing, 0 failing** across 16 files (`fast-check` property tests + unit/regression checks covering backend routes, TMDB/qBittorrent clients, torrent matching, settings masking, watchlist, native UX helpers, discovery/cast helpers, and `pandora-v15` service worker precache).
- `bun run typecheck` (`bunx tsc --noEmit`) → clean.
- `bun run build` and `bun build --no-bundle` across every `public/js/**/*.js` → clean.
- Real Chrome (`ego-browser`) at `360×800`, `390×844`, `430×932`, `768×1024`, and `1280×800`: zero console errors, zero horizontal overflow, ≥ 44×44 px touch targets, ≥ 16 px inputs, working search/cast/person/detail cast-sheet/watchlist/torrent/settings flows.

## Security

- API keys and qBittorrent credentials stay server-side (`0600` file or deployment env) and are **never sent to the browser**; `GET /api/settings` returns only masked hints and sources (`saved` / `env` / `none`).
- All TMDB requests go through an allowlisted backend proxy; all qBittorrent requests run server-side (CORS and mixed-content safe).
- Service worker treats `/api/qbt/*`, `/api/settings*`, and `/api/watchlist*` as network-only (never cached).

## License

TBD.
