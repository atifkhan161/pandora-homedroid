# Pandora HomeDroid — Research Notes

All research behind [`PLAN.md`](./PLAN.md), collected **2026-12-25** from primary sources (repo source code, official docs, API wikis, package registry, platform docs) plus web search results. Every claim in the plan that came from research is recorded here with its source.

---

## 1. Homedroid — the deployment target

**Repository:** <https://github.com/sudiptacmd/homedroid> (v2.1.0 at time of research, GPL-3.0)

### 1.1 What it is

An Android app that turns an old Android 8+ phone (no root) into a home server using an Alpine Linux rootfs (proot). It bundles modules for SSH, web hosting (Caddy), Jellyfin, Immich, qBittorrent, Home Assistant, Vaultwarden, Syncthing, aria2, and more, plus a web dashboard.

### 1.2 Deployments ("basic deployment engine")

Sources read: `app/src/main/java/dev/homedroid/Deploys.kt`, `app/src/main/java/dev/homedroid/DeployCore.kt`, `docs/guides/deploy-hooks.md`, `site/guides/deploy/index.html`.

- **Sources:** Git repository (URL + branch) or uploaded archive (`.zip`, `.tar.gz`, `.tar`, up to 512 MB).
- **Where it runs:** each deployment lives in `/srv/<id>` inside the Alpine rootfs and runs as a supervised process.
- **Environment set by Homedroid:** `$PORT`, `HOST=0.0.0.0`, `NODE_ENV=production`.
- **Ports:** must be 1024–65535 and not in use/reserved. Known reserved ports include 2019 (Caddy admin), 2283, 5432, 6379, 8022, 8080, 8081 (qBittorrent), 8090, 8091, 8096 (Jellyfin), 8123 (Home Assistant), 8800/8801 (dashboard).

### 1.3 Runtime detection and build/start

- Detection order (`DeployCore.kt` → `Runtimes.RULES`): `deno.json` → **`bun.lock` / `bun.lockb` → Bun** → `composer.json` → `package.json` → node → `go.mod` → python → `index.php`/`public/index.php` → **static**.
- **Bun runtime:** Homedroid installs **Bun 1.3.0** (official musl build, checksum-verified; not packaged in Alpine), then runs:
  1. `bun install`
  2. `bun run build` (if `package.json` has a `build` script)
  3. `bun run start` (if present, else `index.ts` / `server.ts`)
- **Static runtime:** serves `dist | build | public | out | _site` through Caddy `file-server`. Not chosen for Pandora because we need an API proxy (TMDB + qBittorrent CORS, key storage, search filtering).
- **Implication:** commit `bun.lock` so detection picks Bun before Node's `package.json` rule; stay compatible with Bun 1.3.0 APIs.

### 1.4 Redeploy behaviour (critical constraint)

- Each build does `git reset --hard FETCH_HEAD` + `git clean -fdx -e node_modules -e .venv` inside the project directory.
- **Anything untracked or gitignored inside `/srv/<id>` is deleted on every deploy** — persistent settings must live outside the checkout (e.g. `~/.config/pandora-homedroid/settings.json` in the Alpine rootfs) or in deployment environment variables.
- Git metadata lives outside the served tree (`/srv/.homedroid/<id>.git`) so `.git/config` and history are not downloadable.

### 1.5 Pipelines and triggers

- **Pipelines:** steps listed in deployment settings or `.homedroid/pipeline.json` (≤ 64 KB), run after install/build and before the new version starts. A failed step **stops the deploy and keeps the previous version running** — suitable for `bun test`.
- **Auto-deploy:** polls the configured branch every **5 minutes**.
- **GitHub webhook:** `POST /hooks/github/<id>` with `X-Hub-Signature-256`; requires the phone to be reachable from GitHub.
- **Deploy hook:** `POST /hooks/deploy/<id>` with `Authorization: Bearer <deploy token>`; `?wait=1` returns after build/pipeline/rollout completes (`200 {"ok":true}` or `500 {"ok":false,"error":…}`).
- **Artifact upload hook:** `POST /hooks/deploy/<id>/artifact` with `.zip`/`.tar.gz`/`.tar` body (uploaded deployments only).
- Tokens/webhook secrets are shown once; the phone stores only hashes.

### 1.6 Bundled qBittorrent module

Source: `app/src/main/assets/apps.json` (module `qbittorrent`).

- **Port:** 8081.
- **Web UI user:** `admin`, with a generated password shown on the module card, stored at `/var/lib/qbittorrent/.homedroid-webui`.
- **Downloads path:** `/media/Downloads`; queuing disabled; keep seeding (`GlobalMaxRatio=-1`, `GlobalMaxSeedingMinutes=-1`), temp path disabled.
- **`WebUI\LocalHostAuth=true`:** every connection, including from `127.0.0.1` on the phone itself, must authenticate.
- **Install script installs:** `qbittorrent-nox curl jq openssl` — **no Python and no search plugins**. qBittorrent's Search engine needs Python + installed plugins, so this must be handled/diagnosed by the app and documented in the README.

---

## 2. TMDB API

Sources: TMDB developer docs (<https://developer.themoviedb.org/docs/getting-started>, reference pages, image basics) and web research on TMDB v3/v4 endpoints.

### 2.1 Authentication

- **v3 API key:** sent as `api_key=<key>` query parameter.
- **v4 Read Access Token:** sent as `Authorization: Bearer <token>` header.
- Plan accepts either in Settings and auto-detects (token starting `eyJ` → Bearer).

### 2.2 Images

- Base URL: `https://image.tmdb.org/t/p/{size}{poster_path|backdrop_path}`.
- Sizes used: `w200`, `w342`, `w500`, `w780`, `w1280`, `original`.

### 2.3 Endpoints used

| Purpose | Endpoint |
|---|---|
| Trending movies/TV | `/3/trending/movie/{day\|week}`, `/3/trending/tv/{day\|week}` |
| Movie lists | `/3/movie/popular`, `/3/movie/top_rated`, `/3/movie/now_playing`, `/3/movie/upcoming` |
| TV lists | `/3/tv/popular`, `/3/tv/top_rated`, `/3/tv/on_the_air`, `/3/tv/airing_today` |
| Discover | `/3/discover/movie` (`with_genres`, `primary_release_year`, `vote_average.gte`, `sort_by`), `/3/discover/tv` (`with_genres`, `first_air_date_year`, `vote_average.gte`, `sort_by`) |
| Search | `/3/search/movie?query=&page=`, `/3/search/tv?query=&page=` |
| Details | `/3/movie/{id}`, `/3/tv/{id}` with `append_to_response=credits,external_ids,videos` |
| Genres | `/3/genre/movie/list`, `/3/genre/tv/list` |

### 2.4 Pagination and limits

- List responses: `page`, `total_pages`, `total_results`, `results[]`.
- TMDB caps pagination at **500 pages** — infinite scroll stops at `total_pages` or 500.
- Server-side TTL cache: 5 minutes for lists/details, 1 hour for genres.

### 2.5 Transient failures and retry policy

Sources: [TMDB Errors](https://developer.themoviedb.org/docs/errors), [TMDB Rate Limiting](https://developer.themoviedb.org/docs/rate-limiting), [TMDB Talk — "API Key Not Working" (Apr 2024)](https://www.themoviedb.org/talk/6612e934d7f4650149689eb1).

- TMDB docs mark codes 24 (504 backend timeout), 43 (502 backend connect failure), 9 (503 offline), 46 (503 maintenance) and 11 (500 internal error) as transient; code 25 is 429 over the ~40 req/s upper range; only 401 code 7 and credential 403s are real auth failures.
- Real-world reports show intermittent `403 ERROR The request could not be satisfied` CloudFront HTML pages and `Connection reset by peer` even with a valid key; forum participants confirm a retry after a short delay succeeds. CloudFront uses 403 for transient blocks, so status alone cannot distinguish it from an invalid credential.
- Implementation: `fetchTmdbJson` retries network errors, timeouts, 5xx, 429 (honoring and capping `Retry-After`), non-TMDB/HTML 403 blocks, and malformed 2xx bodies up to 2 times with bounded equal-jitter exponential backoff (300 ms base, 2 s cap). HTTP 401 and TMDB JSON error bodies (`status_code`/`status_message`/`success:false`) on 403 are auth failures and are not retried; 404 and other 4xx are not retried. Exhausted HTML 403 → `tmdb_error` 502, never `tmdb_auth_failed`.

---

## 3. qBittorrent WebUI API v2

Sources: qBittorrent wiki — [WebUI API (qBittorrent 5.0)](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)), [WebUI API Authentication](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-Authentication), search controller source and release notes (downloadTorrent POST-only change).

### 3.1 Authentication

Two supported modes:

1. **API key (qBittorrent ≥ 5.2.0 / Web API ≥ 2.14.1):** `Authorization: Bearer qbt_…` header. Cannot call `/api/v2/auth/*` endpoints when using an API key.
2. **Cookie session:** `POST /api/v2/auth/login` with form fields `username`, `password`. Server sets a cookie named `SID` or `QBT_SID_<port>` depending on configuration. Send `Referer` and `Origin` matching the qBittorrent host. On `403`, re-login once and retry.

**Homedroid reality:** the bundled qBittorrent module uses `admin` + generated password, and API keys only exist on ≥ 5.2 — so username/password is the reliable primary path there, with API key supported when available.

### 3.2 Endpoints used

| Endpoint | Notes |
|---|---|
| `GET /api/v2/app/version` | Connection/version test |
| `GET /api/v2/search/plugins` | Installed search plugins (name, enabled, URL, categories) |
| `POST /api/v2/search/start` | Form `pattern`, `plugins=enabled`, `category=all` → `{id}`; **409** when 5 search jobs are already running |
| `GET /api/v2/search/status?id=` | Job status incl. `Stopped` |
| `GET /api/v2/search/results?id=` | `{results:[{fileName,fileSize,fileUrl,descrLink,siteUrl,nbSeeders,nbLeechers,engineName?}], status, total}` |
| `POST /api/v2/search/stop` | `id` — stop a running job |
| `POST /api/v2/search/delete` | `id` — free the job slot |
| `POST /api/v2/search/downloadTorrent` | Form `torrentUrl`, `pluginName`. **POST-only since 5.3.0**, available on ≥ 5.0; magnets handled directly, `.torrent` fetched via plugin |
| `POST /api/v2/torrents/add` | Form `urls=…` — fallback when `downloadTorrent` is unavailable |
| `GET /api/v2/torrents/info` | Torrent list (hash, name, state, progress, size, seeds, speed, ETA, …) |
| `GET /api/v2/transfer/info` | Global transfer speeds |
| `POST /api/v2/torrents/stop` / `start` | Form `hashes=` — pause/resume |
| `POST /api/v2/search/installPlugin` | Install a search plugin from URL (helper for Torrents page diagnostics) |

### 3.3 Derived design decisions

- Search lifecycle: start → poll status every 500 ms up to 15 s → fetch results → in `finally`, stop if running + delete, so job slots never leak.
- Backend filters results by title (normalized, diacritics stripped, stop-words removed; token prefix match; year/season boosts; seeders ranking), cap 50 rows.
- Download: try `search/downloadTorrent` with `pluginName` (from result `engineName` or plugin host match), fall back to `torrents/add` with `fileUrl`.
- qBittorrent search needs Python + plugins on the host (see §1.6).

---

## 4. shadcn/ui in vanilla JS — Basecoat

Sources: <https://basecoatui.com/>, <https://basecoatui.com/installation/>, <https://github.com/hunvreus/basecoat>, npm registry `basecoat-css@1.5.2`, Tailkits overview (<https://tailkits.com/components/basecoat-ui>).

- **What:** MIT-licensed UIKit that brings shadcn/ui's look and semantic classes to plain HTML + small vanilla JS files, built on Tailwind CSS v4. No React required.
- **Version verified:** `basecoat-css@1.5.2` on npm (189 files in package; ships `basecoat.cdn.min.css` and `js/all.min.js`).
- **Components (66+):** accordion, alert, alert-dialog, avatar, badge, breadcrumb, button, button-group, card, carousel, checkbox, collapsible, combobox, command, context-menu, data-table, date-picker, dialog (native `<dialog>`), drawer/sheet, dropdown-menu, empty, field, input, label, progress, select, skeleton, spinner, switch, tabs, toast, theme-switcher, sidebar, etc.
- **Accessibility:** native `<dialog>`/popover semantics, keyboard accessible, dark mode via `html.dark`, themable with shadcn CSS variables.
- **Delivery decision:** vendor from `node_modules` at build time into `public/vendor/basecoat/` (no CDN at runtime, no Tailwind CLI, no bundler, no native binaries on the phone). One hand-written `public/css/app.css` for mobile layout and native-feel overrides.
- **Caveat found:** Basecoat's default layouts are desktop-shaped; the mobile-native layer (bottom tab bar, large-title header, bottom sheet, segmented control, chip scroller, poster card) is custom vanilla JS.

---

## 5. Mobile-first, native-feel PWA (2026 research)

Sources: progressivewebapps.com (`design`, `design/app-like-ux`, `platforms/ios-safari`, `manifest/display-modes`, `capabilities/window-controls-overlay`, `reference/manifest-cheatsheet`); Chrome Modern Web Guidance (`form-factor-adaptation`, `natural-interactions`, `ui-behaviors/swipe-to-reveal`); web.dev manifest guide; W3C Web App Manifest; MDN `display_override`; WP-DX feature explorer (cross-document view transitions); OpenPWA iOS measurements; WebKit bugs 325807 and 317153; community write-ups (wingo-ui, react-aria sheet, Edward Kahler, Charles Nagy).

### 5.1 Platform conventions

- **Phones:** primary navigation is a **bottom tab bar** (iOS + Android), 3–5 items, thumb-zone reachable. Desktop uses sidebars/rails; mobile-first design should not start from those.
- **Motion:** transitions explain spatial relationships (push forward from right, back from left), brief 200–300 ms, and switch off under `prefers-reduced-motion`.

### 5.2 Viewport, safe areas, iOS standalone quirks

- Use `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">` and pad with `env(safe-area-inset-top | right | bottom | left)`; add `theme-color` meta.
- **iOS 18.6 measurements (OpenPWA):** with `apple-mobile-web-app-status-bar-style="black-translucent"` + `viewport-fit=cover` in an installed Home Screen app, viewport was 402×874 with safe-area top 62 px / bottom 34 px; with `default` style, inner was 402×812 with top inset 0 and bottom 34 px.
- **iOS 26/27 changes:** WebKit bugs report that in iOS 26/27 Home Screen web apps no longer draw under the status bar; `black-translucent` is **deprecated** and the system draws an opaque band. Community fixes: use `apple-mobile-web-app-status-bar-style="default"` and a fixed opaque band taller than 10 px in standalone mode to avoid the iOS 26 blur bleeding over content.
- **`100dvh` in standalone iOS:** multiple reports show `dvh`/`svh`/`lvh` resolve to the safe-area viewport, not `window.innerHeight`; a `100vh`/standalone override plus safe-area padding is the reliable layout. `100dvh` still preferred in browser tabs where chrome hides/shows.
- **Home indicator:** OS composites the bottom indicator zone from `html`/`body` background; content cannot paint there — pad by `env(safe-area-inset-bottom)`.

### 5.3 Touch, inputs, scrolling, press feedback

- **Touch targets:** at least **24×24 CSS px** (WCAG 2.5.8) and **44×44 px on touch screens** (WCAG 2.5.5); extend hit areas with pseudo-elements if the visual icon is smaller.
- **`touch-action: manipulation`** removes 300 ms double-tap delay; draw custom `:active` press states (scale/opacity) and only then suppress `-webkit-tap-highlight-color`.
- **Inputs:** font-size ≥ **16 px** on phones prevents iOS Safari's focus zoom; use `enterkeyhint="search"`, `inputmode`, `autocomplete` for native keyboards.
- **Scrolling:** rely on native momentum scrolling and **CSS scroll-snap** (`overflow-x: auto; scroll-snap-type: x proximity`) for chip rows/carousels — no JS touch listeners. Use `overscroll-behavior: contain` on inner scrollers/sheets so scroll chaining does not move the page; `none` where bounce/glow is unwanted.
- **Pull-to-refresh / long-press callouts:** suppress on app chrome with `overscroll-behavior` and `-webkit-touch-callout: none` where appropriate, but avoid breaking native gestures.

### 5.4 Bottom sheets and dialogs

- Pattern: fixed bottom element with translateY, drag handle (≥ 44×4 px hit area, 16 px margins), snap points (half/full), swipe-down/backdrop/Escape to close, focus trap + restore, background inert, body scroll lock, `Esc` handling, `aria-modal`, reduced motion respected.
- **Modern CSS-only option:** Popover API `<dialog>`/popover + `scroll-snap-type: y mandatory` produces native-physics swipeable sheets without JS touch handlers (React Aria, Dec 2026); a small pointer-event layer on the drag handle handles snap points/velocity where needed.
- Inputs inside sheets: watch `visualViewport` to resize/snap when the keyboard opens.
- Native `<dialog>` + Basecoat dialog/sheet primitives are the base; our `bottom-sheet.js` wraps it.

### 5.5 Screen transitions

- **Same-document View Transitions:** `document.startViewTransition()` for route changes and shared-element poster → detail hero via `view-transition-name`.
- **Cross-document `@view-transition { navigation: auto }`:** Chrome 126+ (Jun 2024), Safari 18.2+ (Dec 2024), Firefox 162+ (Dec 2026 — newly available 2026-12-08; expected widely available 2029-06-08). Older browsers simply navigate instantly — no feature may depend on the transition.
- Disable transitions under `prefers-reduced-motion: reduce`.

### 5.6 Web App Manifest and installability

- `display_override` is checked **before** `display`, in order; Safari and Firefox ignore `display_override` and use `display`. Keep `display: "standalone"` as the fallback; `window-controls-overlay` is desktop-Chromium-only, `tabbed` is ChromeOS.
- Manifest gotchas: lowercase `sizes` (`192x192`), separate `any` and `maskable` icon entries (not `"any maskable"`), `start_url` inside `scope`, set `id` to keep existing installs stable, serve manifest same-origin with revalidation (no long cache), JSON must be valid.
- Icons: 192, 512, maskable 512, apple-touch-icon.
- **Install/SW need HTTPS or localhost.** On plain LAN HTTP (e.g. `http://<phone-ip>:8790`) the app works in the browser but is not installable and no service worker; Homedroid Domains / Cloudflare Tunnel / Tailscale HTTPS solves it.

### 5.7 Haptics, perception, typography

- **Haptics:** `navigator.vibrate(ms)` works on Android Chrome, silently ignored on iOS — feature-detect and keep optional.
- **Perceived performance:** skeletons that mirror the final layout, fixed aspect-ratio boxes (`aspect-ratio: 2/3`) to avoid layout shift, `loading="lazy" decoding="async"` images, prefetch detail on `pointerdown`, in-memory list cache for instant back-navigation.
- **Native chrome look:** system font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, "Segoe UI", sans-serif`) instead of web fonts; translucent blurred bars (`backdrop-filter: blur(20px) saturate(180%)` with opaque fallback); hairline borders; 8-pt spacing scale; dark default with system theme preference.

---

## 6. Decisions derived from this research

- **Frontend:** vanilla JS ES modules, no framework/bundler; Basecoat 1.5.2 vendored for shadcn tokens/primitives; custom native-feel mobile components (tab bar, large-title header, bottom sheet, segmented control, chip scroller, poster card, view transitions).
- **Backend:** TypeScript on Bun 1.3.0-compatible APIs (`Bun.serve`, `Bun.file`, `fetch`), zero runtime dependencies; allowlisted TMDB proxy; qBittorrent client with auth fallback and search job cleanup; pure filter/rank module with unit tests.
- **Persistence:** settings at `$PANDORA_DATA_DIR/settings.json` or `~/.config/pandora-homedroid/settings.json` (mode 0600), outside `/srv/<id>` because redeploy runs `git clean -fdx`; env fallback (`TMDB_API_KEY`, `QBT_URL`, `QBT_API_KEY`, `QBT_USERNAME`, `QBT_PASSWORD`). For local development, Bun **auto-loads a gitignored `.env` from the repo root** into `process.env` (verified locally with Bun 1.4.5 on 2026-12-26: `bun -e` and `bun server/index.ts` both see `.env` values), so `.env` is the local secrets file (`.env.example` committed as the template); on Homedroid it would be wiped by `git clean -fdx`, so the deployment environment is used there instead.
- **qBittorrent single-plugin search (verified 2026-12-26):** `POST /api/v2/search/start` requires `pattern`, `category`, `plugins`; the `plugins` parameter accepts the keywords `all` / `enabled` / `multi` or **a concrete plugin name used verbatim** (a single non-keyword value becomes the whole plugin list), with multiple names joined by `|` (`params()["plugins"].split('|')`). Source: `src/webui/api/searchcontroller.cpp` — <https://github.com/qbittorrent/qBittorrent/blob/master/src/webui/api/searchcontroller.cpp>. Plugin metadata (`name`, `fullName`, `url`, `supportedCategories`, `enabled`) comes from `GET /api/v2/search/plugins`. So a YTS-only search is `plugins=yts`.
- **YTS plugin status (verified 2026-12-26):** YTS is **not** among the official engines in `qbittorrent/search-plugins` (official list: EZTV, Jackett, LimeTorrents, PirateBay, SolidTorrents, TorLock, TorrentProject, TorrentsCSV), and the earlier official `yts.py` fails to install on some setups — search-plugins issue #419 ("Couldn't install 'yts' search engine plugin. Plugin is not supported", Python 3.10+ type-hint syntax vs older embedded Pythons). Community-fixed builds: v1.9 `https://raw.githubusercontent.com/kyzv/qbittorrent-search-plugins/main/yts.py` (fixes the install error) and v1.6 `https://codeberg.org/lazulyra/qbit-plugins/raw/branch/main/yts/yts.py` (listed on the unofficial-plugins wiki, tested qbt 4.6.2/Python 3.12). Both are third-party Python — the wiki warns to review before installing; both install fine through qBittorrent's `POST /api/v2/search/installPlugin`, which the app's Plugins tab already wraps. Local qBittorrent as of 2026-12-26: v5.3.1, 25 plugins all enabled, **no `yts`** (verified via the app's own `/api/qbt/plugins`).
- **qBittorrent 5.x torrent states (first-party, verified 2026-12-26):** qBittorrent 5.3.1 reports stopped torrents as `stoppedDL` / `stoppedUP` — the 4.x `pausedDL` / `pausedUP` names were renamed in 5.0 (verified via the app's `GET /api/qbt/torrents`: both local stopped torrents report `stoppedDL`). The app's classifier, labels and pause/resume action now handle both vocabularies (CP21, post-ship fix P3).
- **qBittorrent search-engine saturation (observed 2026-12-26):** firing all-plugins (25-plugin) searches in rapid succession can wedge the engine — subsequent jobs return zero results until the 15 s backend timeout, surfacing the sheet's "timed out before any results arrived" empty state. Single-plugin searches stay fast throughout, and the all-plugins pass recovers after the engine settles (~a minute). Not an app bug — the partial-results state is the designed handling — but worth knowing when testing.
- **YTS v1.9 installs and searches on qBittorrent 5.3.1 (verified 2026-12-26):** after a safe-scan (stdlib + framework imports only, no exec/eval/subprocess/socket/file-writes), the kyzv v1.9 plugin was installed through the app's Plugins tab and immediately returned live results for a `plugins=yts` scoped search. The local install reported 26/26 plugins enabled.
- **Deployment:** Homedroid Git deployment, commit `bun.lock` → Bun runtime, port **8790** (chosen by the principal), `bun run build`, `bun run start`, `.homedroid/pipeline.json` running `bun test`.
- **Mobile-first:** all screens designed/verified at 360–430 px first, Interceptor device emulation at 390×844 primary plus 360×800 and 430×932; tablet/desktop 768/1280 as progressive enhancement.

---

## 7. References

### Homedroid
- Repository: <https://github.com/sudiptacmd/homedroid>
- README: <https://github.com/sudiptacmd/homedroid/blob/main/README.md>
- Deployment guide page: <https://github.com/sudiptacmd/homedroid/blob/main/site/guides/deploy/index.html> (live: <https://homedroid.seltiv.com/guides/deploy/>)
- Deploy hooks for CI: <https://github.com/sudiptacmd/homedroid/blob/main/docs/guides/deploy-hooks.md>
- `Deploys.kt`: <https://github.com/sudiptacmd/homedroid/blob/main/app/src/main/java/dev/homedroid/Deploys.kt>
- `DeployCore.kt`: <https://github.com/sudiptacmd/homedroid/blob/main/app/src/main/java/dev/homedroid/DeployCore.kt>
- `apps.json` (module definitions): <https://github.com/sudiptacmd/homedroid/blob/main/app/src/main/assets/apps.json>

### TMDB
- Getting started: <https://developer.themoviedb.org/docs/getting-started>
- API reference (example: search movie): <https://developer.themoviedb.org/reference/search-movie>
- Image basics: <https://developer.themoviedb.org/docs/image-basics>

### qBittorrent
- WebUI API (qBittorrent 5.0): <https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)>
- WebUI API Authentication: <https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-Authentication>

### Basecoat / shadcn in vanilla JS
- Basecoat UI: <https://basecoatui.com/>
- Installation: <https://basecoatui.com/installation/>
- GitHub: <https://github.com/hunvreus/basecoat>
- npm package: <https://www.npmjs.com/package/basecoat-css>
- Overview article: <https://tailkits.com/components/basecoat-ui>

### Mobile-first, native-feel PWA
- PWA UX & design principles: <https://progressivewebapps.com/design>
- App-like UX patterns (touch, viewport, keyboard): <https://progressivewebapps.com/design/app-like-ux>
- PWAs on iOS & iPadOS: <https://progressivewebapps.com/platforms/ios-safari>
- PWA display modes: <https://progressivewebapps.com/manifest/display-modes>
- Window Controls Overlay: <https://progressivewebapps.com/capabilities/window-controls-overlay>
- Manifest cheat sheet: <https://progressivewebapps.com/reference/manifest-cheatsheet>
- web.dev — Create the manifest file (`display_override`): <https://web.dev/articles/add-manifest>
- W3C Web App Manifest: <https://www.w3.org/TR/appmanifest>
- MDN `display_override`: <https://developer.mozilla.org/en-US/docs/Web/Manifest/display_override>
- MDN Window Controls Overlay API: <https://developer.mozilla.org/en-US/docs/Web/API/Window_Controls_Overlay_API>
- Chrome Modern Web Guidance — Adapt to the form factor: <https://developer.chrome.com/docs/modern-web-guidance/guides/user-experience/form-factor-adaptation>
- Chrome Modern Web Guidance — Natural interactions: <https://developer.chrome.com/docs/modern-web-guidance/guides/user-experience/natural-interactions>
- Chrome Modern Web Guidance — Swipe to reveal: <https://developer.chrome.com/docs/modern-web-guidance/guides/ui-behaviors/swipe-to-reveal>
- WP-DX — Cross-document view transitions support: <https://web-platform-dx.github.io/web-features-explorer/features/cross-document-view-transitions>
- OpenPWA — `black-translucent` viewport geometry on iOS: <https://openpwa.net/lab/behaviour/status-bar-black-translucent-geometry>
- OpenPWA — iOS status bar colour and geometry: <https://openpwa.net/guides/field-notes-status-bar-geometry>
- WebKit bug 325807 (iOS 27 Home Screen status bar regression): <https://bugs.webkit.org/show_bug.cgi?id=325807>
- WebKit bug 317153 (iOS 27 fullscreen status bar): <https://bugs.webkit.org/show_bug.cgi?id=317153>
- Edward Kahler — WebKit PWA safe-area layout ceiling: <https://blog.edwardkahler.com/blog/webkit-pwa-safe-area>
- Charles Nagy — iOS 26 status bar blur fix: <https://charlesnagy.info/it/ios26-pwa-status-bar>
- Wingo UI — Web app that feels native (12 fixes): <https://wingo-ui.com/blog/web-app-that-feels-native>
- React Aria — Swipeable sheet with CSS scroll snap: <https://react-aria.adobe.com/blog/sheet>
- Apple HIG — Gestures: <https://developer.apple.com/design/human-interface-guidelines/gestures>
