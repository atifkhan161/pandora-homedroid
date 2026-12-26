# Pandora HomeDroid

A basic installable PWA that browses **movies and TV shows** from TMDB, searches torrents through **qBittorrent's search engine**, and sends results to qBittorrent for download. Built **mobile-screen-first with a native-app feel** using **vanilla JavaScript + Basecoat** (the shadcn/ui look for plain HTML) and deployed with **Homedroid's deployment engine** on an Android phone.

> **Status:** Tasks 1–9 complete (scaffold + settings store/API + TMDB proxy + qBittorrent client/routes/title matcher + mobile shell/components/PWA + browse/search pages + detail pages/torrent sheet + torrents/settings pages + tablet/desktop enhancement and verification); Task 10 (final docs) pending. The plan, research, testable contract and task queue are all in [`docs/`](./docs): [`PLAN.md`](./docs/PLAN.md), [`RESEARCH.md`](./docs/RESEARCH.md), [`requirements.md`](./docs/requirements.md), [`design.md`](./docs/design.md), and [`tasks.md`](./docs/tasks.md).

## Features (planned)

- **Movies & TV sections** with TMDB list filters and infinite scroll:
  - Movies: Trending (day/week), Popular, Top Rated, Now Playing, Upcoming, Discover (genre, year, min rating, sort).
  - TV: Trending (day/week), Popular, Top Rated, On The Air, Airing Today, Discover (genre, first-air year, min rating, sort).
- **Search** movies and TV shows via TMDB.
- **Detail pages** with backdrop, poster, metadata, genres, cast, and TV season selector.
- **Find Torrents** bottom sheet: prefilled with `Title Year` (movies) or `Title S01N` (TV), runs a qBittorrent search, filters results server-side by title, ranks by year/season match and seeders, and downloads with one tap.
- **Torrents page**: live torrent list, download/upload speeds, progress, filter by state, pause/resume, plugin diagnostics and search-plugin install helper.
- **Settings panel**: TMDB credential (v3 key or v4 token), qBittorrent URL + API key or username/password, connection tests, masked source badges; secrets stay on the server.
- **Native-feeling mobile PWA**: bottom tab bar, large-title collapsing header, bottom sheets with drag/snap, safe-area aware, system fonts, 44 px touch targets, View Transitions with fallback, offline app shell, hand-written service worker.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Vanilla JS ES modules, no framework, no bundler |
| UI | Basecoat CSS 1.5.2 (shadcn/ui look, vendored at build time) + small custom native-feel components |
| Backend | TypeScript on Bun 1.3.0-compatible APIs (zero runtime deps) |
| Persistence | `~/.config/pandora-homedroid/settings.json` (0600) or env vars |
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
bun run build     # vendors Basecoat CSS/JS into public/vendor/basecoat/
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
| `bun run dev` | Start the dev server on port 8787 |
| `bun run build` | Copy Basecoat assets into `public/vendor/basecoat/` |
| `bun run start` | Start the server (`bun server/index.ts`) |
| `bun test` | Run unit tests (stubbed fetch, no live creds) |
| `bun run typecheck` | `bunx tsc --noEmit` |

## Deploying to Homedroid

Pandora is designed for [Homedroid](https://github.com/sudiptacmd/homedroid) (`sudiptacmd/homedroid`), which runs an Alpine home server on an Android phone. See `docs/PLAN.md` §8 for full details.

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

- **Settings persistence:** every redeploy runs `git reset --hard` + `git clean -fdx` inside the project folder, so settings saved in the checkout would be deleted. Pandora stores settings at `~/.config/pandora-homedroid/settings.json` (mode `0600`), outside the checkout. Deployment env vars work as a fallback.
- **qBittorrent module:** Homedroid's bundled qBittorrent runs on port **8081** with Web UI user `admin` and a generated password shown on the module card (`/var/lib/qbittorrent/.homedroid-webui`). `WebUI\LocalHostAuth=true` means the backend always authenticates. Downloads go to `/media/Downloads`.
- **Search engine prerequisites:** qBittorrent's Search feature needs **Python** on the phone and installed **search plugins**, which the module does not ship by default. The app's Torrents page reports diagnostics and can install a plugin from a URL; install Python in the Homedroid Alpine environment and at least one search plugin (qBittorrent Web UI → Search → Search plugins) before searching.
- **PWA install / service worker:** requires **HTTPS or localhost**. On plain LAN HTTP (`http://<phone-ip>:8790`) the app works in the browser but is not installable; use a Homedroid verified domain, Cloudflare Tunnel, or Tailscale HTTPS for full PWA installation.

## Security

- API keys and qBittorrent credentials are stored server-side only (`0600` file or deployment env) and are **never sent to the browser**; the Settings API returns masked hints.
- All TMDB requests go through an allowlisted backend proxy; all qBittorrent requests are made server-side (CORS and mixed-content safe).
- `GET /api/settings` reports only configuration sources (`saved` / `env` / `none`), never raw values.

## License

TBD.
