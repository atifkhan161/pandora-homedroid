// Settings page: grouped inset cards for TMDB and qBittorrent credentials,
// connection tests with inline diagnostics, source badges, per-field Clear,
// theme override and Save. Stored secrets are never rendered into the DOM.
import { api } from "../api.js";
import { createSegmented } from "../components/segmented.js";
import { createEmptyState } from "../components/empty-state.js";
import { createSkeleton } from "../components/skeleton.js";
import { haptic } from "../components/haptics.js";
import { showToast } from "../components/toast.js";
import { iconElement } from "../icons.js";
import { isSettingsDirty } from "../ux.js";
import { DEFAULT_WATCH_REGION, WATCH_REGION_OPTIONS, normalizeWatchRegion } from "../smart-discovery.js";
import {
  THEME_PRESETS,
  readStoredThemePrefs,
  saveThemePrefs,
  applyThemePrefs,
  shouldShowThemeReset,
  nextPresetIndex,
} from "../themes.js";

// ---- Pure helpers (DOM-free, property-tested by pages.test.ts) -------------

export const SETTINGS_FIELDS = Object.freeze([
  "tmdbCredential",
  "qbtUrl",
  "qbtApiKey",
  "qbtUsername",
  "qbtPassword",
]);

/** Validate a qBittorrent base URL the same way the server does. */
export function validateQbtUrl(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "URL must be a string" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter the qBittorrent URL, e.g. http://127.0.0.1:8081" };
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "That URL is not valid. Try something like http://127.0.0.1:8081",
    };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "URL must start with http:// or https://" };
  }
  if (!url.hostname) {
    return { ok: false, error: "URL must include a host" };
  }
  url.username = "";
  url.password = "";
  const pathname = url.pathname.replace(/\/+$/, "");
  return {
    ok: true,
    value: `${url.protocol}//${url.host}${pathname}`,
  };
}

/**
 * Build a `PUT /api/settings` payload from form values and pending clear
 * flags. Empty (or whitespace-only) values are omitted so existing values are
 * kept; clear flags win over any typed value. Invalid qbtUrl values produce
 * an error and are omitted.
 */
export function buildSettingsPayload(form = {}, options = {}) {
  const errors = {};
  const payload = {};
  const clear = {};
  const values = form && typeof form === "object" ? form : {};
  const clearFlags =
    options && options.clear && typeof options.clear === "object"
      ? options.clear
      : {};

  for (const field of SETTINGS_FIELDS) {
    if (clearFlags[field] === true) {
      clear[field] = true;
      continue;
    }
    const raw = values[field];
    if (typeof raw !== "string") continue;
    if (raw.trim() === "") continue;
    if (field === "qbtUrl") {
      const result = validateQbtUrl(raw);
      if (!result.ok) {
        errors.qbtUrl = result.error;
        continue;
      }
      payload.qbtUrl = result.value;
    } else if (field === "qbtPassword") {
      payload.qbtPassword = raw;
    } else {
      payload[field] = raw.trim();
    }
  }

  if (Object.keys(clear).length > 0) payload.clear = clear;
  return { ok: Object.keys(errors).length === 0, payload, errors };
}

/** Human label for a settings source badge. */
export function sourceLabel(source) {
  if (source === "saved") return "Saved";
  if (source === "env") return "Environment";
  return "Not set";
}

/**
 * Plan what a Test button must do before it can test: the connection test
 * resolves credentials from saved settings on the server, so any pending
 * form change (a typed value or a clear flag) must be saved first, or the
 * token the user just typed never reaches the API. `shouldSave` is true
 * exactly when the payload is valid and non-empty; an invalid form never
 * saves and never tests. Pure — property-tested by pages.test.ts (CP23).
 */
export function planTestSequence(form = {}, options = {}) {
  const result = buildSettingsPayload(form, options);
  const shouldSave = result.ok && Object.keys(result.payload).length > 0;
  return { ok: result.ok, payload: result.payload, errors: result.errors, shouldSave };
}

// ---- Page implementation ---------------------------------------------------

function createSettingsSkeleton() {
  const wrap = document.createElement("div");
  wrap.className = "settings-skeleton";
  wrap.setAttribute("role", "status");
  wrap.setAttribute("aria-label", "Loading settings");
  for (let i = 0; i < 3; i += 1) {
    wrap.append(createSkeleton({ height: 148, radius: 16 }));
  }
  return wrap;
}

function createCard({ title, description }) {
  const card = document.createElement("section");
  card.className = "settings-card";

  const heading = document.createElement("h2");
  heading.className = "settings-card__title";
  heading.textContent = title;

  card.append(heading);
  if (description) {
    const desc = document.createElement("p");
    desc.className = "settings-card__description text-muted";
    desc.textContent = description;
    card.append(desc);
  }

  const body = document.createElement("div");
  body.className = "settings-card__body";
  card.append(body);

  const diagnostics = document.createElement("div");
  diagnostics.className = "settings-diagnostics";
  diagnostics.hidden = true;
  diagnostics.setAttribute("role", "status");
  diagnostics.setAttribute("aria-live", "polite");
  card.append(diagnostics);

  return { card, body, diagnostics };
}

function renderDiagnostics(panel, { ok, message, lines = [] }) {
  panel.hidden = false;
  panel.className = `settings-diagnostics is-${ok ? "success" : "error"}`;
  panel.replaceChildren();

  const head = document.createElement("p");
  head.className = "settings-diagnostics__message";
  head.textContent = `${ok ? "✓" : "✗"} ${message}`;
  panel.append(head);

  if (lines.length > 0) {
    const list = document.createElement("ul");
    list.className = "settings-diagnostics__list";
    for (const line of lines) {
      if (typeof line !== "string" || !line.trim()) continue;
      const item = document.createElement("li");
      item.textContent = line;
      list.append(item);
    }
    if (list.childElementCount > 0) panel.append(list);
  }
}

export function createSettingsPage({ signal } = {}) {
  const section = document.createElement("section");
  section.className = "page page--settings";

  let destroyed = false;
  let loadGeneration = 0;
  let view = null;
  let saving = false;
  const pendingClear = new Set();

  function isAbort(err) {
    return Boolean(err && (err.name === "AbortError" || err.name === "TimeoutError"));
  }

  function renderSkeleton() {
    section.replaceChildren(createSettingsSkeleton());
  }

  function renderLoadError(err) {
    const wrap = document.createElement("div");
    wrap.className = "settings-load-error";
    wrap.append(
      createEmptyState({
        iconName: "alert-triangle",
        heading: "Couldn't load settings",
        description:
          err && typeof err.message === "string" && err.message.trim()
            ? err.message
            : "Could not load settings from the Pandora server.",
      }),
    );
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--primary";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      haptic(6);
      void loadSettings();
    });
    wrap.append(retry);
    section.replaceChildren(wrap);
  }

  function render() {
    pendingClear.clear();
    const form = document.createElement("form");
    form.className = "settings-form";
    form.noValidate = true;

    const fieldViews = view?.fields ?? {};
    const defaults = view?.defaults ?? {};

    function fieldHelp(field, fieldView) {
      const source = fieldView?.source ?? "none";
      if (source === "saved") {
        return "Saved on the server. Leave blank to keep it.";
      }
      if (source === "env") {
        return "Coming from the deployment environment. Leave blank to keep it.";
      }
      return "Not set yet.";
    }

    function fieldPlaceholder(field, fieldView) {
      const source = fieldView?.source ?? "none";
      if (field === "qbtUrl") {
        if (fieldView?.hint) return fieldView.hint;
        return defaults.qbtUrl || "http://127.0.0.1:8081";
      }
      if (source === "none" || !fieldView?.configured) {
        if (field === "qbtApiKey") return "Paste API key";
        if (field === "tmdbCredential") return "Paste TMDB key or token";
        if (field === "qbtUsername") return "admin";
        if (field === "qbtPassword") return "Web UI password";
        return "";
      }
      if (field === "qbtUsername") return `Current: ${fieldView.hint ?? "set"}`;
      if (fieldView.hint) return `Leave blank to keep ${fieldView.hint}`;
      return "Leave blank to keep existing";
    }

    function createField(field, { label, type = "text", placeholder, inputmode, autocomplete = "off" }) {
      const fieldView = fieldViews[field] ?? {
        configured: false,
        source: "none",
      };
      const source = fieldView.source ?? "none";

      const container = document.createElement("div");
      container.className = "settings-field";
      container.dataset.field = field;

      const head = document.createElement("div");
      head.className = "settings-field__head";

      const labelEl = document.createElement("label");
      labelEl.className = "settings-field__label";
      const inputId = `settings-${field}`;
      labelEl.setAttribute("for", inputId);
      labelEl.textContent = label;

      const badge = document.createElement("span");
      badge.className = `settings-badge settings-badge--${source}`;
      badge.textContent = sourceLabel(source);

      head.append(labelEl, badge);

      let clearButton = null;
      if (source === "saved") {
        clearButton = document.createElement("button");
        clearButton.type = "button";
        clearButton.className = "settings-clear";
        clearButton.textContent = "Clear";
        clearButton.setAttribute("aria-pressed", "false");
        head.append(clearButton);
      }

      const input = document.createElement("input");
      input.id = inputId;
      input.name = field;
      input.type = type;
      input.className = "input settings-input";
      input.placeholder = placeholder ?? fieldPlaceholder(field, fieldView);
      input.autocomplete = autocomplete;
      input.autocapitalize = "off";
      input.spellcheck = false;
      if (inputmode) input.setAttribute("inputmode", inputmode);
      input.value = "";

      let inputHost = input;
      if (type === "password") {
        const secretWrap = document.createElement("div");
        secretWrap.className = "settings-secret-wrap";
        input.classList.add("settings-input--secret");

        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "icon-button settings-secret-toggle";
        toggle.setAttribute("aria-label", `Show ${label}`);
        toggle.setAttribute("aria-pressed", "false");
        const eyeIcon = iconElement("eye", { size: 18 });
        if (eyeIcon) toggle.append(eyeIcon);
        toggle.addEventListener("click", () => {
          const reveal = input.type === "password";
          input.type = reveal ? "text" : "password";
          toggle.setAttribute("aria-pressed", String(reveal));
          toggle.setAttribute("aria-label", `${reveal ? "Hide" : "Show"} ${label}`);
          const nextIcon = iconElement(reveal ? "eye-off" : "eye", { size: 18 });
          if (nextIcon) toggle.replaceChildren(nextIcon);
          haptic(6);
        });
        secretWrap.append(input, toggle);
        inputHost = secretWrap;
      }

      input.addEventListener("input", () => {
        updateDirtyState();
      });

      const help = document.createElement("p");
      help.className = "settings-field__help text-muted";
      help.textContent = fieldHelp(field, fieldView);

      const errorEl = document.createElement("p");
      errorEl.className = "settings-field__error";
      errorEl.id = `${inputId}-error`;
      errorEl.setAttribute("role", "alert");
      errorEl.hidden = true;
      input.setAttribute("aria-describedby", errorEl.id);

      container.append(head, inputHost, help, errorEl);

      if (clearButton) {
        clearButton.addEventListener("click", () => {
          if (destroyed) return;
          haptic(6);
          if (pendingClear.has(field)) {
            pendingClear.delete(field);
          } else {
            pendingClear.add(field);
            input.value = "";
          }
          const clearing = pendingClear.has(field);
          clearButton.textContent = clearing ? "Undo clear" : "Clear";
          clearButton.setAttribute("aria-pressed", String(clearing));
          container.classList.toggle("is-clearing", clearing);
          badge.textContent = clearing ? "Will clear" : sourceLabel(source);
          badge.className = `settings-badge settings-badge--${clearing ? "clearing" : source}`;
          input.disabled = clearing;
          help.textContent = clearing
            ? "This saved value will be removed when you save."
            : fieldHelp(field, fieldView);
          updateDirtyState();
        });
      }

      return { container, input, errorEl };
    }

    function createTestButton(service, diagnostics) {
      diagnostics.dataset.service = service;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn settings-test";
      button.dataset.service = service;
      const label = service === "tmdb" ? "Test TMDB" : "Test qBittorrent";
      button.textContent = label;

      // render() rebuilds the form after a save, so always resolve the
      // current button, panel and Save button from the live section.
      const currentTestButton = () =>
        section.querySelector(`.settings-test[data-service="${service}"]`);
      const currentPanel = () =>
        section.querySelector(`.settings-diagnostics[data-service="${service}"]`);
      const currentSaveButton = () =>
        section.querySelector(".settings-save");

      function showPending(panel) {
        panel.hidden = false;
        panel.className = "settings-diagnostics is-pending";
        panel.replaceChildren();
        const pending = document.createElement("p");
        pending.className = "settings-diagnostics__message";
        pending.textContent = "Testing connection…";
        panel.append(pending);
      }

      function setBusy(btn, busy, text) {
        if (!btn) return;
        btn.disabled = busy;
        if (busy) {
          btn.setAttribute("aria-busy", "true");
          if (text) btn.textContent = text;
        } else {
          btn.removeAttribute("aria-busy");
          btn.textContent = text ?? label;
        }
      }

      button.addEventListener("click", async () => {
        if (destroyed || button.disabled || saving) return;
        haptic(6);
        clearErrors();

        // The test resolves credentials from saved settings, so pending
        // form changes must be saved first (R8.3): the token the user just
        // typed has to reach the server before the test can use it.
        const plan = planTestSequence(collectFormValues(), {
          clear: clearFlagsFromPendingClear(),
        });
        if (!plan.ok) {
          applyFieldErrors(plan.errors);
          haptic(8);
          return;
        }

        saving = true;
        setBusy(currentTestButton(), true, plan.shouldSave ? "Saving…" : "Testing…");
        try {
          if (plan.shouldSave) {
            const updated = await api.saveSettings(plan.payload, {
              signal: signal ?? undefined,
            });
            if (destroyed) return;
            if (updated && typeof updated === "object") view = updated;
            pendingClear.clear();
            render();
            // render() replaced the form; aim the rest of the flow at the
            // fresh button/panel and keep the Save button busy while testing.
            setBusy(currentTestButton(), true, "Testing…");
            setBusy(currentSaveButton(), true, "Save");
            showToast("Settings saved", { type: "success" });
          }
          const panel = currentPanel() ?? diagnostics;
          showPending(panel);
          try {
            const result = await api.testService(service, {
              signal: signal ?? undefined,
            });
            if (destroyed) return;
            renderDiagnostics(panel, {
              ok: result?.ok === true,
              message: result?.message || "Connection OK",
              lines: Array.isArray(result?.diagnostics) ? result.diagnostics : [],
            });
            haptic(8);
          } catch (err) {
            if (destroyed || isAbort(err)) return;
            renderDiagnostics(panel, {
              ok: false,
              message: err?.message || "Connection test failed",
              lines:
                err?.code && err.code !== "unknown" ? [`Code: ${err.code}`] : [],
            });
            haptic(8);
          }
        } catch (err) {
          if (destroyed || isAbort(err)) return;
          showToast(err?.message || "Could not save settings", { type: "error" });
          haptic(8);
        } finally {
          saving = false;
          setBusy(currentTestButton(), false);
          const saveBtn = currentSaveButton();
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.removeAttribute("aria-busy");
            saveBtn.textContent = "Save";
          }
        }
      });

      return button;
    }

    // ---- TMDB card --------------------------------------------------------
    const tmdbCard = createCard({
      title: "TMDB",
      description:
        "Use a TMDB v3 API key or a v4 Read Access Token. It stays on your server and is never shown again.",
    });
    tmdbCard.body.append(
      createField("tmdbCredential", {
        label: "TMDB credential",
        type: "password",
        autocomplete: "new-password",
      }).container,
    );
    const tmdbActions = document.createElement("div");
    tmdbActions.className = "settings-actions";
    tmdbActions.append(createTestButton("tmdb", tmdbCard.diagnostics));
    tmdbCard.body.append(tmdbActions);

    // ---- qBittorrent card -------------------------------------------------
    const qbtCard = createCard({
      title: "qBittorrent",
      description:
        "Connect to the qBittorrent Web UI. Use an API key (qBittorrent 5.2+) or username and password. Homedroid's bundled module uses admin with the password on its module card.",
    });

    qbtCard.body.append(
      createField("qbtUrl", {
        label: "qBittorrent URL",
        type: "url",
        placeholder: fieldPlaceholder("qbtUrl", fieldViews.qbtUrl),
        inputmode: "url",
        autocomplete: "off",
      }).container,
      createField("qbtApiKey", {
        label: "API key",
        type: "password",
        autocomplete: "new-password",
      }).container,
    );

    const details = document.createElement("details");
    details.className = "settings-details";
    const summary = document.createElement("summary");
    summary.className = "settings-details__summary";
    summary.textContent = "Username & password instead";
    details.append(summary);
    const usernameField = createField("qbtUsername", {
      label: "Username",
      autocomplete: "username",
    });
    const passwordField = createField("qbtPassword", {
      label: "Password",
      type: "password",
      autocomplete: "new-password",
    });
    details.append(usernameField.container, passwordField.container);
    if (
      fieldViews.qbtUsername?.configured ||
      fieldViews.qbtPassword?.configured
    ) {
      details.open = true;
    }
    qbtCard.body.append(details);

    const qbtActions = document.createElement("div");
    qbtActions.className = "settings-actions";
    qbtActions.append(createTestButton("qbt", qbtCard.diagnostics));
    qbtCard.body.append(qbtActions);

    // ---- Appearance card --------------------------------------------------
    const regionCard = createCard({
      title: "Watch region",
      description:
        "Choose your country for Where to Watch streaming badges and Discover provider filters.",
    });
    const regionSelect = document.createElement("select");
    regionSelect.className = "select settings-region-select";
    regionSelect.name = "watchRegion";
    regionSelect.setAttribute("aria-label", "Watch region");
    for (const opt of WATCH_REGION_OPTIONS) {
      const el = document.createElement("option");
      el.value = opt.code;
      el.textContent = opt.label;
      regionSelect.append(el);
    }
    regionSelect.value = normalizeWatchRegion(view?.watchRegion ?? DEFAULT_WATCH_REGION);
    regionSelect.addEventListener("change", async () => {
      if (destroyed) return;
      haptic(6);
      try {
        const updated = await api.saveSettings(
          { watchRegion: regionSelect.value },
          { signal: signal ?? undefined },
        );
        if (destroyed) return;
        if (updated && typeof updated === "object") view = updated;
        showToast(`Watch region set to ${regionSelect.value}`, { type: "success" });
      } catch (err) {
        if (destroyed) return;
        showToast(err?.message || "Could not save watch region", { type: "error" });
      }
    });
    regionCard.body.append(regionSelect);

    const themeCard = createCard({
      title: "Appearance",
      description:
        "Choose Dark, Light, or System, then pick an inspired theme. Applies immediately on this device.",
    });
    let themePrefs = readStoredThemePrefs();
    applyThemePrefs(themePrefs);

    function currentPolarity() {
      if (themePrefs.mode === "light") return "light";
      if (themePrefs.mode === "dark") return "dark";
      const prefersLight = Boolean(
        typeof window !== "undefined" &&
          window.matchMedia?.("(prefers-color-scheme: light)")?.matches,
      );
      return prefersLight ? "light" : "dark";
    }

    function galleryColumns() {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return 2;
      }
      if (window.matchMedia("(min-width: 1024px)").matches) return 5;
      if (window.matchMedia("(min-width: 600px)").matches) return 3;
      return 2;
    }

    const themeSegmented = createSegmented({
      options: [
        { value: "dark", label: "Dark" },
        { value: "light", label: "Light" },
        { value: "system", label: "System" },
      ],
      value: themePrefs.mode,
      label: "Theme",
      className: "settings-theme-segmented",
      onChange(next) {
        if (destroyed) return;
        // createSegmented already fires haptic(6) for click/keyboard.
        themePrefs = saveThemePrefs({ mode: next });
        applyThemePrefs(themePrefs);
        syncThemeGallery();
        updateThemeResetVisibility();
      },
    });

    const themeGallery = document.createElement("div");
    themeGallery.className = "theme-grid";
    themeGallery.setAttribute("role", "radiogroup");
    themeGallery.setAttribute("aria-label", "Theme preset");
    const themeCards = [];

    for (const [index, preset] of THEME_PRESETS.entries()) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "theme-card";
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", String(preset.id === themePrefs.preset));
      card.setAttribute("aria-label", `${preset.name} — ${preset.inspiration}`);
      card.dataset.preset = preset.id;
      card.tabIndex = preset.id === themePrefs.preset ? 0 : -1;

      const swatch = document.createElement("span");
      swatch.className = "theme-swatch";
      swatch.setAttribute("aria-hidden", "true");
      const palette = currentPolarity() === "light" ? preset.light : preset.dark;
      swatch.style.background = palette.bg;
      const surface = document.createElement("span");
      surface.className = "theme-swatch__surface";
      surface.style.background = palette.surface;
      const pill = document.createElement("span");
      pill.className = "theme-swatch__pill";
      pill.style.background = palette.accent;
      const radiusSample = document.createElement("span");
      radiusSample.className = "theme-swatch__radius";
      radiusSample.style.background = palette.surface2;
      radiusSample.style.borderRadius = preset.radiusSm;
      swatch.append(surface, pill, radiusSample);

      const name = document.createElement("span");
      name.className = "theme-card__name";
      name.textContent = preset.name;
      const caption = document.createElement("span");
      caption.className = "theme-card__caption";
      caption.textContent = preset.inspiration;
      const check = document.createElement("span");
      check.className = "theme-card__check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = "✓";

      card.append(swatch, name, caption, check);
      themeCards.push({ card, preset, index, swatch, surface, pill, radiusSample });
      themeGallery.append(card);
    }

    function selectPreset(presetId) {
      if (destroyed) return;
      if (themePrefs.preset !== presetId) {
        themePrefs = saveThemePrefs({ preset: presetId });
        applyThemePrefs(themePrefs);
        haptic(6);
      }
      syncThemeGallery();
      updateThemeResetVisibility();
    }

    function syncThemeGallery() {
      const paletteKey = currentPolarity() === "light" ? "light" : "dark";
      for (const { card, preset, swatch, surface, pill, radiusSample } of themeCards) {
        const active = preset.id === themePrefs.preset;
        card.setAttribute("aria-checked", String(active));
        card.classList.toggle("is-active", active);
        card.tabIndex = active ? 0 : -1;
        const palette = preset[paletteKey];
        swatch.style.background = palette.bg;
        surface.style.background = palette.surface;
        pill.style.background = palette.accent;
        radiusSample.style.background = palette.surface2;
      }
    }

    const themeActions = document.createElement("div");
    themeActions.className = "theme-actions";
    const themeReset = document.createElement("button");
    themeReset.type = "button";
    themeReset.className = "btn btn--ghost theme-reset";
    themeReset.textContent = "Reset to default";
    themeReset.hidden = !shouldShowThemeReset(themePrefs);
    themeReset.addEventListener("click", () => {
      if (destroyed) return;
      haptic(6);
      themePrefs = saveThemePrefs({ mode: "dark", preset: "default" });
      applyThemePrefs(themePrefs);
      themeSegmented.setValue("dark");
      syncThemeGallery();
      updateThemeResetVisibility();
      const active = themeCards.find(({ preset }) => preset.id === themePrefs.preset);
      if (active && typeof active.card.focus === "function") active.card.focus();
    });
    themeActions.append(themeReset);

    function updateThemeResetVisibility() {
      themeReset.hidden = !shouldShowThemeReset(themePrefs);
    }

    for (const { card, preset, index } of themeCards) {
      card.addEventListener("click", () => {
        selectPreset(preset.id);
      });
      card.addEventListener("keydown", (event) => {
        const keys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);
        if (!keys.has(event.key)) return;
        event.preventDefault();
        const nextIndex = nextPresetIndex(
          index,
          event.key,
          themeCards.length,
          galleryColumns(),
        );
        const target = themeCards[nextIndex];
        if (!target) return;
        if (typeof target.card.focus === "function") target.card.focus();
        selectPreset(target.preset.id);
      });
    }

    syncThemeGallery();
    themeCard.body.append(themeSegmented.element, themeGallery, themeActions);

    // ---- Save / reset bar -------------------------------------------------
    const saveBar = document.createElement("div");
    saveBar.className = "settings-savebar";

    const resetButton = document.createElement("button");
    resetButton.type = "button";
    resetButton.className = "btn btn--ghost settings-reset";
    resetButton.textContent = "Reset";
    resetButton.addEventListener("click", () => {
      if (destroyed || saving) return;
      haptic(6);
      pendingClear.clear();
      render();
    });

    const saveButton = document.createElement("button");
    saveButton.type = "submit";
    saveButton.className = "btn btn--primary settings-save";
    saveButton.textContent = "Save";

    saveBar.append(resetButton, saveButton);

    function updateDirtyState() {
      const dirty = isSettingsDirty(
        collectFormValues(),
        clearFlagsFromPendingClear(),
      );
      saveBar.classList.toggle("is-clean", !dirty);
      saveBar.setAttribute("aria-hidden", String(!dirty));
      resetButton.disabled = !dirty || saving;
      saveButton.disabled = !dirty || saving;
    }

    function clearErrors() {
      for (const fieldEl of form.querySelectorAll(".settings-field")) {
        const errEl = fieldEl.querySelector(".settings-field__error");
        if (errEl) {
          errEl.textContent = "";
          errEl.hidden = true;
        }
        const input = fieldEl.querySelector(".settings-input");
        if (input) input.removeAttribute("aria-invalid");
      }
    }

    function setFieldError(field, message) {
      const fieldEl = form.querySelector(`.settings-field[data-field="${field}"]`);
      if (!fieldEl) return;
      const errEl = fieldEl.querySelector(".settings-field__error");
      if (errEl) {
        errEl.textContent = message;
        errEl.hidden = false;
      }
      const input = fieldEl.querySelector(".settings-input");
      if (input) input.setAttribute("aria-invalid", "true");
    }

    function collectFormValues() {
      const values = {};
      for (const field of SETTINGS_FIELDS) {
        const input = form.elements.namedItem(field);
        values[field] =
          input && typeof input.value === "string" && !input.disabled
            ? input.value
            : "";
      }
      return values;
    }

    function clearFlagsFromPendingClear() {
      const clearFlags = {};
      for (const field of pendingClear) clearFlags[field] = true;
      return clearFlags;
    }

    function applyFieldErrors(errors) {
      let firstField = null;
      for (const [field, message] of Object.entries(errors ?? {})) {
        setFieldError(field, message);
        if (!firstField) firstField = field;
      }
      if (firstField) {
        const input = form.elements.namedItem(firstField);
        if (input && typeof input.focus === "function") input.focus();
      }
      return firstField;
    }

    async function save() {
      if (destroyed || saving) return;
      clearErrors();
      const plan = planTestSequence(collectFormValues(), {
        clear: clearFlagsFromPendingClear(),
      });
      if (!plan.ok) {
        applyFieldErrors(plan.errors);
        haptic(8);
        showToast("Check the highlighted settings", { type: "error" });
        return;
      }

      saving = true;
      saveButton.disabled = true;
      saveButton.setAttribute("aria-busy", "true");
      saveButton.textContent = "Saving…";
      try {
        const updated = await api.saveSettings(plan.payload, {
          signal: signal ?? undefined,
        });
        if (destroyed) return;
        if (updated && typeof updated === "object") view = updated;
        saving = false;
        haptic(8);
        render();
        showToast("Settings saved", { type: "success" });
      } catch (err) {
        if (destroyed || isAbort(err)) return;
        saving = false;
        showToast(err?.message || "Could not save settings", { type: "error" });
        saveButton.disabled = false;
        saveButton.removeAttribute("aria-busy");
        saveButton.textContent = "Save";
      }
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void save();
    });

    form.append(tmdbCard.card, qbtCard.card, regionCard.card, themeCard.card, saveBar);
    section.replaceChildren(form);
    updateDirtyState();
  }

  async function loadSettings() {
    const myGen = ++loadGeneration;
    renderSkeleton();
    try {
      const data = await api.getSettings({ signal: signal ?? undefined });
      if (destroyed || myGen !== loadGeneration) return;
      view = data ?? { fields: {}, defaults: {} };
      render();
    } catch (err) {
      if (destroyed || myGen !== loadGeneration || isAbort(err)) return;
      renderLoadError(err);
    }
  }

  function cleanup() {
    destroyed = true;
    loadGeneration += 1;
  }

  if (signal?.aborted) destroyed = true;
  else signal?.addEventListener("abort", cleanup, { once: true });

  void loadSettings();

  return {
    element: section,
    cleanup,
    title: "Settings",
  };
}
