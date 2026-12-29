// App shell: collapsing header, 5-tab bottom bar, live region, offline and
// install banners, toast host and update-available toast.
import { createAppHeader } from "./app-header.js";
import { createTabBar } from "./tab-bar.js";
import { iconElement } from "../icons.js";
import { initToasts, showToast } from "./toast.js";
import { INSTALL_COOLDOWN_MS, shouldShowInstallBanner } from "../ux.js";

const INSTALL_DISMISSED_KEY = "pandora-install-dismissed-at";

export function createAppShell({ doc = document, onBack, onNavigate } = {}) {
  const win = doc.defaultView ?? window;

  const headerRoot = doc.getElementById("header-root");
  const tabBarRoot = doc.getElementById("tab-bar-root");
  const shellEl = doc.getElementById("app-shell");
  const offlineBanner = doc.getElementById("offline-banner");
  const installBanner = doc.getElementById("install-banner");
  const liveRegion = doc.getElementById("live-region");
  const toastContainer = doc.getElementById("toast-container");
  const updateToast = doc.getElementById("update-toast");

  initToasts(toastContainer);

  const header = createAppHeader({
    title: "Pandora",
    back: false,
    onBack:
      typeof onBack === "function"
        ? onBack
        : () => win.history.back(),
  });
  if (headerRoot) headerRoot.replaceChildren(header.element);

  const tabBar = createTabBar({
    path: win.location.pathname,
    onNavigate,
  });
  if (tabBarRoot) tabBarRoot.replaceChildren(tabBar.element);

  let announceTimer = null;
  function announce(message) {
    if (!liveRegion) return;
    if (announceTimer !== null) clearTimeout(announceTimer);
    liveRegion.textContent = "";
    announceTimer = setTimeout(() => {
      announceTimer = null;
      liveRegion.textContent = String(message ?? "");
    }, 30);
  }

  // ---- Offline banner -----------------------------------------------------
  let offline = false;
  function renderOfflineBanner() {
    if (!offlineBanner) return;
    offlineBanner.hidden = !offline;
    if (!offline) return;
    const iconNode = iconElement("wifi-off", { size: 18 });
    const text = doc.createElement("span");
    text.textContent =
      "You're offline — cached content only until you reconnect.";
    offlineBanner.replaceChildren(
      ...(iconNode ? [iconNode] : []),
      text,
    );
  }
  function handleOnline() {
    offline = false;
    renderOfflineBanner();
    showToast("Back online", { type: "success", duration: 2000 });
    announce("Back online");
  }
  function handleOffline() {
    offline = true;
    renderOfflineBanner();
    announce("You are offline");
  }
  win.addEventListener("online", handleOnline);
  win.addEventListener("offline", handleOffline);
  offline = win.navigator?.onLine === false;
  renderOfflineBanner();

  // ---- Install banner -----------------------------------------------------
  let deferredPrompt = null;
  let isDetailRoute = false;
  let dismissedAt = null;
  try {
    const raw = win.localStorage?.getItem(INSTALL_DISMISSED_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) dismissedAt = parsed;
    }
  } catch {
    dismissedAt = null;
  }

  function isStandalone() {
    return Boolean(
      win.matchMedia?.("(display-mode: standalone)")?.matches ||
        win.navigator?.standalone === true,
    );
  }

  function hideInstallBanner() {
    if (!installBanner) return;
    installBanner.hidden = true;
    installBanner.replaceChildren();
  }

  function showInstallBanner() {
    if (!installBanner || !deferredPrompt) return;
    if (
      !shouldShowInstallBanner({
        isStandalone: isStandalone(),
        isDetailRoute,
        dismissedAt,
        now: Date.now(),
        ttlMs: INSTALL_COOLDOWN_MS,
      })
    ) {
      hideInstallBanner();
      return;
    }
    const iconNode = iconElement("download-cloud", { size: 18 });
    const text = doc.createElement("span");
    text.className = "install-banner__text";
    text.textContent = "Install Pandora app";

    const installButton = doc.createElement("button");
    installButton.type = "button";
    installButton.className = "btn btn--sm install-banner__install";
    installButton.textContent = "Install";
    installButton.addEventListener("click", async () => {
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      hideInstallBanner();
      if (!promptEvent) return;
      try {
        promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice?.outcome === "accepted") {
          showToast("Installing Pandora…", { type: "success" });
        } else {
          showToast("Install dismissed");
        }
      } catch {
        showToast("Install prompt is unavailable", { type: "error" });
      }
    });

    const dismissButton = doc.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "icon-button install-banner__dismiss";
    dismissButton.setAttribute("aria-label", "Dismiss install prompt");
    dismissButton.innerHTML = iconElement("x", { size: 18 })?.outerHTML ?? "×";
    dismissButton.addEventListener("click", () => {
      dismissedAt = Date.now();
      try {
        win.localStorage?.setItem(INSTALL_DISMISSED_KEY, String(dismissedAt));
      } catch {
        // ignore storage failures
      }
      hideInstallBanner();
      announce("Install prompt dismissed");
    });

    installBanner.replaceChildren(
      ...(iconNode ? [iconNode] : []),
      text,
      installButton,
      dismissButton,
    );
    installBanner.hidden = false;
  }

  function handleBeforeInstallPrompt(event) {
    event.preventDefault();
    deferredPrompt = event;
    showInstallBanner();
  }
  function handleAppInstalled() {
    deferredPrompt = null;
    hideInstallBanner();
    showToast("Pandora installed", { type: "success" });
    announce("Pandora installed");
  }
  win.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  win.addEventListener("appinstalled", handleAppInstalled);

  // ---- Update toast -------------------------------------------------------
  let updateReload = null;
  function showUpdateToast(onReload) {
    if (!updateToast) return;
    updateToast.hidden = false;
    const button = updateToast.querySelector("[data-update-reload]");
    if (!button) return;
    button.disabled = false;
    button.textContent = "Reload";
    updateReload = onReload;
    button.onclick = () => {
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = "Reloading…";
      if (typeof updateReload === "function") updateReload();
      else win.location.reload();
    };
  }

  function setTitle(title) {
    header.setTitle(title);
  }
  function setBack(show) {
    header.setBack(show);
  }
  function setActions(actions) {
    header.setActions(actions);
  }
  function setActiveTab(path) {
    tabBar.setActive(path);
  }
  function setTabBarHidden(hidden) {
    const hide = Boolean(hidden);
    if (tabBar.element) tabBar.element.hidden = hide;
    if (tabBarRoot) tabBarRoot.hidden = hide;
    shellEl?.classList.toggle("tab-hidden", hide);
  }
  function setHeaderHidden(hidden) {
    const hide = Boolean(hidden);
    if (header.element) header.element.hidden = hide;
    if (headerRoot) headerRoot.hidden = hide;
    shellEl?.classList.toggle("header-hidden", hide);
  }
  function setDetailRoute(isDetail) {
    isDetailRoute = Boolean(isDetail);
    shellEl?.classList.toggle("is-detail", isDetailRoute);
    doc.documentElement.classList.toggle("is-detail", isDetailRoute);
    if (isDetailRoute) {
      hideInstallBanner();
    } else if (deferredPrompt) {
      showInstallBanner();
    }
  }

  function destroy() {
    if (announceTimer !== null) clearTimeout(announceTimer);
    win.removeEventListener("online", handleOnline);
    win.removeEventListener("offline", handleOffline);
    win.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    win.removeEventListener("appinstalled", handleAppInstalled);
    header.destroy();
  }

  return {
    header,
    tabBar,
    announce,
    setTitle,
    setBack,
    setActions,
    setActiveTab,
    setTabBarHidden,
    setHeaderHidden,
    setDetailRoute,
    showUpdateToast,
    destroy,
    isOffline: () => offline,
  };
}
