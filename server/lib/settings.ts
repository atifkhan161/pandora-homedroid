import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ValidationError } from "./errors.ts";
import { guardBaseUrl } from "./http.ts";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

export const FIELD_NAMES = [
  "tmdbCredential",
  "qbtUrl",
  "qbtApiKey",
  "qbtUsername",
  "qbtPassword",
] as const;

export type FieldName = (typeof FIELD_NAMES)[number];
export type SettingsSource = "saved" | "env" | "none";

export const ENV_NAMES: Record<FieldName, string> = {
  tmdbCredential: "TMDB_API_KEY",
  qbtUrl: "QBT_URL",
  qbtApiKey: "QBT_API_KEY",
  qbtUsername: "QBT_USERNAME",
  qbtPassword: "QBT_PASSWORD",
};

export const DEFAULT_QBT_URL = "http://127.0.0.1:8081";
export const DEFAULT_WATCH_REGION = "US";

const SECRET_FIELDS: ReadonlySet<FieldName> = new Set<FieldName>([
  "tmdbCredential",
  "qbtApiKey",
  "qbtPassword",
]);

export interface Settings {
  tmdbCredential?: string;
  qbtUrl?: string;
  qbtApiKey?: string;
  qbtUsername?: string;
  qbtPassword?: string;
  watchRegion?: string;
}

export interface SettingsPatch extends Partial<Record<FieldName, string>> {
  watchRegion?: string;
  clear?: Partial<Record<FieldName, boolean>>;
}

export interface ResolvedField {
  source: SettingsSource;
  value?: string;
}

export interface SettingsFieldView {
  configured: boolean;
  source: SettingsSource;
  hint?: string;
}

export interface SettingsView {
  fields: Record<FieldName, SettingsFieldView>;
  defaults: { qbtUrl: string; watchRegion: string };
  watchRegion: string;
}

export interface ResolvedSettings {
  tmdbCredential?: string;
  qbtUrl: string;
  qbtApiKey?: string;
  qbtUsername?: string;
  qbtPassword?: string;
  watchRegion: string;
}

export interface SettingsStoreOptions {
  env?: Record<string, string | undefined>;
  filePath?: string;
}

function isInside(parent: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function settingsPath(
  env: Record<string, string | undefined> = process.env,
): string {
  const fallback = path.join(
    os.homedir(),
    ".config",
    "pandora-homedroid",
    "settings.json",
  );
  const rawDir = env.PANDORA_DATA_DIR?.trim();
  if (rawDir) {
    const candidate = path.resolve(rawDir, "settings.json");
    // Settings must never live inside the checkout: Homedroid wipes it on redeploy.
    if (!isInside(REPO_ROOT, candidate)) return candidate;
  }
  return fallback;
}

function resolveFile(opts: SettingsStoreOptions): string {
  if (opts.filePath) return path.resolve(opts.filePath);
  return settingsPath(opts.env ?? process.env);
}

function sanitizeLoaded(raw: unknown): Settings {
  const result: Settings = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
  const obj = raw as Record<string, unknown>;
  for (const field of FIELD_NAMES) {
    const value = obj[field];
    if (typeof value === "string" && value !== "") result[field] = value;
  }
  if (typeof obj.watchRegion === "string" && /^[A-Z]{2}$/.test(obj.watchRegion)) {
    result.watchRegion = obj.watchRegion;
  }
  return result;
}

export function loadSettings(opts: SettingsStoreOptions = {}): Settings {
  const file = resolveFile(opts);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    return {};
  }
  try {
    return sanitizeLoaded(JSON.parse(text));
  } catch {
    return {};
  }
}

function normalizeFieldValue(field: FieldName, raw: string): string {
  switch (field) {
    case "qbtUrl":
      return guardBaseUrl(raw);
    case "tmdbCredential":
    case "qbtApiKey": {
      const value = raw.trim();
      if (!value) {
        throw new ValidationError(`${field} must not be blank`);
      }
      if (value.length > 1024 || /[\s\u0000-\u001f\u007f]/.test(value)) {
        throw new ValidationError(
          field === "tmdbCredential"
            ? "TMDB credential is not valid"
            : "qBittorrent API key is not valid",
        );
      }
      return value;
    }
    case "qbtUsername": {
      const value = raw.trim();
      if (!value) {
        throw new ValidationError("qBittorrent username must not be blank");
      }
      if (value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) {
        throw new ValidationError("qBittorrent username is not valid");
      }
      return value;
    }
    case "qbtPassword":
      if (raw.length > 1024 || /[\u0000-\u001f\u007f]/.test(raw)) {
        throw new ValidationError("qBittorrent password is not valid");
      }
      return raw;
  }
}

function serializeSettings(settings: Settings): string {
  const ordered: Record<string, string> = {};
  for (const field of FIELD_NAMES) {
    const value = settings[field];
    if (value !== undefined && value !== "") ordered[field] = value;
  }
  if (settings.watchRegion && /^[A-Z]{2}$/.test(settings.watchRegion)) {
    ordered.watchRegion = settings.watchRegion;
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

function writeSettingsFile(settings: Settings, opts: SettingsStoreOptions): void {
  const file = resolveFile(opts);
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random()
    .toString(16)
    .slice(2)}.tmp`;
  const content = serializeSettings(settings);
  try {
    writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // temp file may not exist
    }
    throw err;
  }
}

export function saveSettings(
  patch: SettingsPatch,
  opts: SettingsStoreOptions = {},
): Settings {
  if (!patch || typeof patch !== "object") {
    throw new ValidationError("Settings patch must be an object");
  }
  const next: Settings = { ...loadSettings(opts) };

  for (const field of FIELD_NAMES) {
    if (patch.clear?.[field] === true) {
      delete next[field];
      continue;
    }
    const raw = patch[field];
    if (raw === undefined) continue;
    if (typeof raw !== "string") {
      throw new ValidationError(`${field} must be a string`);
    }
    // An empty (or whitespace-only) field means "keep the existing value".
    if (raw.trim() === "") continue;
    next[field] = normalizeFieldValue(field, raw);
  }
  if (patch.watchRegion !== undefined) {
    if (typeof patch.watchRegion !== "string") {
      throw new ValidationError("watchRegion must be a 2-letter ISO code");
    }
    const upper = patch.watchRegion.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(upper)) {
      throw new ValidationError("watchRegion must be a 2-letter ISO code");
    }
    next.watchRegion = upper;
  }

  writeSettingsFile(next, opts);
  return next;
}

export function resolveField(
  field: FieldName,
  saved: Settings,
  env: Record<string, string | undefined> = process.env,
): ResolvedField {
  const savedValue = saved[field];
  if (typeof savedValue === "string" && savedValue !== "") {
    return { source: "saved", value: savedValue };
  }
  const envValue = env[ENV_NAMES[field]];
  if (typeof envValue === "string" && envValue !== "") {
    return { source: "env", value: envValue };
  }
  return { source: "none" };
}

function maskSecret(value: string): string {
  if (value.length > 4) return `••••${value.slice(-4)}`;
  return "••••";
}

export function maskedView(opts: SettingsStoreOptions = {}): SettingsView {
  const env = opts.env ?? process.env;
  const saved = loadSettings(opts);
  const fields = {} as Record<FieldName, SettingsFieldView>;
  for (const field of FIELD_NAMES) {
    const resolved = resolveField(field, saved, env);
    if (resolved.source === "none" || resolved.value === undefined) {
      fields[field] = { configured: false, source: "none" };
    } else {
      fields[field] = {
        configured: true,
        source: resolved.source,
        hint: SECRET_FIELDS.has(field)
          ? maskSecret(resolved.value)
          : resolved.value,
      };
    }
  }
  const watchRegion =
    saved.watchRegion && /^[A-Z]{2}$/.test(saved.watchRegion)
      ? saved.watchRegion
      : DEFAULT_WATCH_REGION;
  return {
    fields,
    defaults: { qbtUrl: DEFAULT_QBT_URL, watchRegion: DEFAULT_WATCH_REGION },
    watchRegion,
  };
}

export function resolveSettings(
  opts: SettingsStoreOptions = {},
): ResolvedSettings {
  const env = opts.env ?? process.env;
  const saved = loadSettings(opts);
  const watchRegion =
    saved.watchRegion && /^[A-Z]{2}$/.test(saved.watchRegion)
      ? saved.watchRegion
      : DEFAULT_WATCH_REGION;
  const result: ResolvedSettings = {
    qbtUrl:
      resolveField("qbtUrl", saved, env).value ?? DEFAULT_QBT_URL,
    watchRegion,
  };
  const tmdbCredential = resolveField("tmdbCredential", saved, env).value;
  const qbtApiKey = resolveField("qbtApiKey", saved, env).value;
  const qbtUsername = resolveField("qbtUsername", saved, env).value;
  const qbtPassword = resolveField("qbtPassword", saved, env).value;
  if (tmdbCredential !== undefined) result.tmdbCredential = tmdbCredential;
  if (qbtApiKey !== undefined) result.qbtApiKey = qbtApiKey;
  if (qbtUsername !== undefined) result.qbtUsername = qbtUsername;
  if (qbtPassword !== undefined) result.qbtPassword = qbtPassword;
  return result;
}
