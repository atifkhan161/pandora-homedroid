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

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

export type MediaType = "movie" | "tv";

export interface WatchlistEntry {
  mediaType: MediaType;
  id: number;
  title: string;
  posterPath: string | null;
  year: number | null;
  rating: number | null;
  addedAt: string;
}

export interface WatchlistFile {
  version: 1;
  items: WatchlistEntry[];
}

export interface WatchlistStoreOptions {
  env?: Record<string, string | undefined>;
  filePath?: string;
  now?: () => Date;
}

export interface WatchlistSnapshot {
  title: string;
  posterPath: string | null;
  year: number | null;
  rating: number | null;
}

export function watchlistEntryKey(entry: {
  mediaType: MediaType;
  id: number;
}): string {
  return `${entry.mediaType}:${entry.id}`;
}

function isInside(parent: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function watchlistPath(
  env: Record<string, string | undefined> = process.env,
): string {
  const home = env.HOME?.trim() || os.homedir();
  const fallback = path.resolve(
    home,
    ".config",
    "pandora-homedroid",
    "watchlist.json",
  );
  const rawDir = env.PANDORA_DATA_DIR?.trim();
  if (rawDir) {
    const candidate = path.resolve(rawDir, "watchlist.json");
    // The watchlist must never live inside the checkout: Homedroid wipes it on redeploy.
    if (!isInside(REPO_ROOT, candidate)) return candidate;
  }
  return fallback;
}

function resolveFile(opts: WatchlistStoreOptions): string {
  if (opts.filePath) return path.resolve(opts.filePath);
  return watchlistPath(opts.env ?? process.env);
}

export function parseMediaType(value: unknown): MediaType {
  if (value !== "movie" && value !== "tv") {
    throw new ValidationError('mediaType must be "movie" or "tv"');
  }
  return value;
}

export function parseWatchlistId(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new ValidationError("id must be a positive integer");
  }
  return value;
}

function normalizeTitle(value: unknown): string {
  if (typeof value !== "string") {
    throw new ValidationError("title must be a string");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ValidationError("title must not be blank");
  }
  if (trimmed.length > 300) {
    throw new ValidationError("title must be 300 characters or fewer");
  }
  return trimmed;
}

function normalizePosterPath(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new ValidationError("posterPath must be a string or null");
  }
  if (value.length > 500 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ValidationError(
      "posterPath must be 500 characters or fewer without control characters",
    );
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeYear(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1800 ||
    value > 2200
  ) {
    throw new ValidationError("year must be an integer between 1800 and 2200");
  }
  return value;
}

function normalizeRating(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 10
  ) {
    throw new ValidationError("rating must be a number between 0 and 10");
  }
  return value;
}

export function validateWatchlistEntry(input: unknown): WatchlistSnapshot {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ValidationError("Watchlist entry body must be a JSON object");
  }
  const obj = input as Record<string, unknown>;
  return {
    title: normalizeTitle(obj.title),
    posterPath: normalizePosterPath(obj.posterPath),
    year: normalizeYear(obj.year),
    rating: normalizeRating(obj.rating),
  };
}

function sanitizeLoadedEntry(raw: unknown): WatchlistEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  try {
    const mediaType = parseMediaType(obj.mediaType);
    const id = parseWatchlistId(obj.id);
    const snapshot = validateWatchlistEntry(obj);
    if (
      typeof obj.addedAt !== "string" ||
      !Number.isFinite(Date.parse(obj.addedAt))
    ) {
      return null;
    }
    return {
      mediaType,
      id,
      ...snapshot,
      addedAt: obj.addedAt,
    };
  } catch {
    return null;
  }
}

export function loadWatchlist(
  opts: WatchlistStoreOptions = {},
): WatchlistEntry[] {
  const file = resolveFile(opts);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.items)) return [];

  const seen = new Set<string>();
  const items: WatchlistEntry[] = [];
  for (const raw of obj.items) {
    const entry = sanitizeLoadedEntry(raw);
    if (!entry) continue;
    const key = watchlistEntryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(entry);
  }
  return items;
}

function sortEntries(items: WatchlistEntry[]): WatchlistEntry[] {
  return [...items].sort((a, b) => {
    const timeDiff = Date.parse(b.addedAt) - Date.parse(a.addedAt);
    if (timeDiff !== 0) return timeDiff;
    const ak = watchlistEntryKey(a);
    const bk = watchlistEntryKey(b);
    return ak < bk ? -1 : ak > bk ? 1 : 0;
  });
}

export function listWatchlist(
  opts: WatchlistStoreOptions = {},
): WatchlistEntry[] {
  return sortEntries(loadWatchlist(opts));
}

export function getWatchlistEntry(
  mediaTypeInput: unknown,
  idInput: unknown,
  opts: WatchlistStoreOptions = {},
): WatchlistEntry | undefined {
  const mediaType = parseMediaType(mediaTypeInput);
  const id = parseWatchlistId(idInput);
  const key = `${mediaType}:${id}`;
  return loadWatchlist(opts).find(
    (entry) => watchlistEntryKey(entry) === key,
  );
}

function serializeWatchlist(items: WatchlistEntry[]): string {
  return `${JSON.stringify({ version: 1, items }, null, 2)}\n`;
}

function writeWatchlistFile(
  items: WatchlistEntry[],
  opts: WatchlistStoreOptions,
): void {
  const file = resolveFile(opts);
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random()
    .toString(16)
    .slice(2)}.tmp`;
  try {
    writeFileSync(tmp, serializeWatchlist(items), {
      encoding: "utf8",
      mode: 0o600,
    });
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

export function upsertWatchlistEntry(
  mediaTypeInput: unknown,
  idInput: unknown,
  body: unknown,
  opts: WatchlistStoreOptions = {},
): { item: WatchlistEntry; created: boolean } {
  const mediaType = parseMediaType(mediaTypeInput);
  const id = parseWatchlistId(idInput);
  const snapshot = validateWatchlistEntry(body);
  const key = `${mediaType}:${id}`;
  const items = loadWatchlist(opts);
  const existingIndex = items.findIndex(
    (entry) => watchlistEntryKey(entry) === key,
  );
  const existing = existingIndex >= 0 ? items[existingIndex] : undefined;
  const addedAt =
    existing?.addedAt ?? (opts.now ? opts.now() : new Date()).toISOString();
  const item: WatchlistEntry = {
    mediaType,
    id,
    ...snapshot,
    addedAt,
  };
  const next = [...items];
  if (existingIndex >= 0) {
    next[existingIndex] = item;
  } else {
    next.push(item);
  }
  const sorted = sortEntries(next);
  writeWatchlistFile(sorted, opts);
  return { item, created: existing === undefined };
}

export function removeWatchlistEntry(
  mediaTypeInput: unknown,
  idInput: unknown,
  opts: WatchlistStoreOptions = {},
): { removed: boolean } {
  const mediaType = parseMediaType(mediaTypeInput);
  const id = parseWatchlistId(idInput);
  const key = `${mediaType}:${id}`;
  const items = loadWatchlist(opts);
  const next = items.filter((entry) => watchlistEntryKey(entry) !== key);
  if (next.length === items.length) return { removed: false };
  writeWatchlistFile(sortEntries(next), opts);
  return { removed: true };
}
