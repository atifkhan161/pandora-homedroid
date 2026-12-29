# Pandora HomeDroid deployment

Deploy target: a **Homedroid** server (Alpine home server on an Android phone, `sudiptacmd/homedroid`) running this repo as deployment **`pandora`**, served at **`http://<phone-ip>:8790`**.

Deployment is **Git-push driven**: Homedroid polls the branch (auto-deploy every 5 minutes) and redeploys run `git reset --hard` + `git clean -fdx` inside `/srv/pandora` before starting the new version. You never copy files onto the phone directly.

## 1. One-time setup (Homedroid dashboard)

1. **Push this repo to GitHub** (public, or private + deploy token in Homedroid's Git access section).
2. Dashboard → **Deployments → New deployment → From Git**:
   - **Name:** `pandora` → lives in `/srv/pandora`
   - **Port:** `8790`
   - **Repository URL:** your GitHub repo URL · **Branch:** `main`
   - **Runtime:** `auto` (detected as **Bun** via the committed `bun.lock`) or force `bun`
   - **Build command:** `bun run build`
   - **Start command:** `bun run start`
3. **Environment (deployment env vars, all optional)** — saved panel values still win over these (`saved → env → none`):
   - `TMDB_API_KEY` — TMDB v3 API key or v4 Read Access Token
   - `QBT_URL=http://127.0.0.1:8081`
   - `QBT_USERNAME=admin`, `QBT_PASSWORD=<module-card password>`
   - `QBT_API_KEY` — qBittorrent 5.2+ API key instead of login
   - `HOST=0.0.0.0`, `PORT=8790` (Homedroid sets these itself)
   - `PANDORA_DATA_DIR` — data dir for `settings.json` and `watchlist.json` (default `~/.config/pandora-homedroid/` on the phone's rootfs, dir `0700`, files `0600`; both survive redeploys)
4. **qBittorrent module prerequisites** (before searching):
   - Install + start the qBittorrent module; open its card → copy the generated Web UI password → set `QBT_USERNAME=admin` + password in Settings (or env).
   - Search needs **Python** on the phone and at least one enabled **search plugin** (qBittorrent Web UI → Search → Search plugins, or the install-by-URL helper on our `/torrents` Plugins tab).
   - `WebUI\LocalHostAuth=true` means the backend always authenticates; the app handles API-key or cookie login itself.

## 2. Deploying a new version

```bash
# 1. Bump the service worker version BEFORE pushing (stale clients keep old JS).
#    public/sw.js: const VERSION = "pandora-v<N>";  bump N on every deploy.
# 2. Run the pre-deploy checks locally.
bun test && bun run typecheck && bun run build
# 3. Commit everything and push the branch Homedroid polls (main).
git push origin main
# 4. Homedroid auto-deploy polls every 5 min; or press Redeploy in the dashboard,
#    or POST the deploy hook from CI: POST /hooks/deploy/pandora?wait=1 with
#    Authorization: Bearer <token> (needs public reachability).
# 5. Open http://<phone-ip>:8790 and reload once; a hard reload (Ctrl-Shift-R) is
#    enough if the page shows stale UI after a redeploy.
```

The committed **`.homedroid/pipeline.json`** runs `bun test` before each new version starts; a failing step stops the deploy and keeps the previous version running.

### Service worker cache rule (mandatory)

`public/sw.js` precaches every JS module keyed by `const VERSION = "pandora-v<N>"`. **Every deploy must bump `N`** (current: `pandora-v10`), or installed clients keep serving the old precached modules after a redeploy — the app looks updated but runs old code. `tests/property/pwa.test.ts` fails if a new module is added without updating `APP_SHELL`; bump `VERSION` in the same commit as any `public/js/**` change.

## 3. First-run on the phone

1. Open `http://<phone-ip>:8790` on the phone browser (LAN HTTP works; PWA install needs HTTPS — Homedroid verified domain, Cloudflare Tunnel or Tailscale).
2. Settings panel: paste TMDB credential + qBittorrent credentials, **Save**, then **Test TMDB** / **Test qBittorrent** (Test buttons save pending changes first).
3. Browse → movie/TV → detail page → tap the **bookmark** toggle to add/remove the title; open `/watchlist` (header Watchlist action on Movies/TV/Search) to filter All/Movies/TV or remove tiles. The list is stored server-side in `$PANDORA_DATA_DIR/watchlist.json` else `~/.config/pandora-homedroid/watchlist.json` and survives redeploys.
4. Detail page → **Find Torrents** → pills scope the search to one plugin (**YTS default when installed**); download a row to send it to qBittorrent.
5. Torrents page: state filter, pause/resume per torrent; Plugins tab shows search-plugin diagnostics + install-by-URL.

## 4. Verification after deploy

- `GET /api/health` → `{"ok":true}`
- Browse + search + detail render (TMDB proxy allowlist).
- Detail bookmark toggles add/remove; `/watchlist` lists saved titles newest-first with All/Movies/TV filters and remove; reload and redeploy keep the list (`GET /api/watchlist`).
- Find Torrents returns rows and a download lands in qBittorrent (`GET /api/qbt/torrents` or the Torrents page).
- Zero console errors; bottom sheet drag/dismiss at phone width.
- If the phone is unreachable from the dev machine, verify through the dashboard's deployment logs (Start command output) instead of the phone browser.

## 5. Phone SSH access (dev machines only)

`tools/ssh-connect.sh` connects to the physical test phone over SSH for manual checks (port-forward the dashboard with `--forward`). Default host/port can be overridden with `HOMEDROID_SSH_HOST` / `HOMEDROID_SSH_PORT` / `HOMEDROID_SSH_USER` — the phone's DHCP address may change between sessions; check `192.168.1.4` (dashboard) and the DHCP pool before assuming reachability.
