/**
 * Pure title filter and ranking for qBittorrent search results (PLAN.md §5.2).
 * No I/O; safe on arbitrary/empty input.
 */

export const STOP_WORDS: ReadonlySet<string> = new Set([
  "the",
  "a",
  "an",
  "of",
  "and",
  "to",
  "in",
]);

export const MAX_RESULTS = 50;

export interface RankedResult {
  fileName: string;
  sizeBytes: number;
  seeders: number;
  leechers: number;
  siteUrl: string;
  descrLink: string;
  fileUrl: string;
  pluginName: string | null;
  score: number;
}

export interface MatchOptions {
  title: string;
  year?: number;
  season?: number;
  episode?: number;
}

interface Candidate {
  row: RankedResult;
  titleStrength: number;
  yearMatched: boolean;
  seasonMatched: boolean;
  episodeMatched: boolean;
}

/**
 * Lowercase, strip diacritics (NFKD + marks), map punctuation/whitespace runs
 * to single spaces, trim. Idempotent: normalizeName(normalizeName(s)) === normalizeName(s).
 */
export function normalizeName(input: unknown): string {
  if (typeof input !== "string") return "";
  return input
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function tokenize(input: unknown): string[] {
  const normalized = normalizeName(input);
  if (normalized === "") return [];
  return normalized.split(" ");
}

function significantTokens(input: unknown): string[] {
  return tokenize(input).filter(
    (token) => token.length >= 2 && !STOP_WORDS.has(token),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Detect season markers in a normalized filename: `s0?N` (optionally followed
 * by `eNN`), `season N`, or `NxNN`.
 */
export function hasSeasonMarker(fileName: unknown, season: number): boolean {
  if (!Number.isInteger(season) || season < 0) return false;
  const normalized = normalizeName(fileName);
  if (normalized === "") return false;
  const n = escapeRegExp(String(season));
  const patterns = [
    new RegExp(`(?:^|\\s)s0?${n}(?:e\\d+)?(?:\\s|$)`),
    new RegExp(`(?:^|\\s)season\\s+0?${n}(?:\\s|$)`),
    new RegExp(`(?:^|\\s)${n}x\\d+(?:\\s|$)`),
  ];
  return patterns.some((pattern) => pattern.test(normalized));
}

function episodeMarkersIn(fileName: unknown): { season: number; episode: number }[] {
  const normalized = normalizeName(fileName);
  if (normalized === "") return [];
  const out: { season: number; episode: number }[] = [];
  for (const m of normalized.matchAll(/(?:^|\s)s0?(\d{1,3})e0?(\d{1,3})(?:\s|$)/g)) {
    out.push({ season: Number(m[1]), episode: Number(m[2]) });
  }
  for (const m of normalized.matchAll(/(?:^|\s)(\d{1,3})x0?(\d{1,3})(?:\s|$)/g)) {
    out.push({ season: Number(m[1]), episode: Number(m[2]) });
  }
  return out;
}

interface TokenMatch {
  matched: boolean;
  score: number;
}

function matchTitleTokens(
  titleTokens: string[],
  fileTokens: string[],
  fileName: string,
): TokenMatch {
  if (titleTokens.length === 0) return { matched: true, score: 0 };

  let score = 0;
  let allMatched = true;
  for (const titleToken of titleTokens) {
    let best = 0;
    for (const fileToken of fileTokens) {
      if (fileToken === titleToken) {
        best = Math.max(best, 3);
      } else if (fileToken.startsWith(titleToken)) {
        best = Math.max(best, 2);
      } else if (fileToken.length >= 2 && titleToken.startsWith(fileToken)) {
        best = Math.max(best, 1);
      }
    }
    if (best === 0) {
      allMatched = false;
      break;
    }
    score += best;
  }
  if (allMatched) return { matched: true, score };

  // Whitespace-invariant fallback: "Spider Man" matches "Spiderman.2002".
  const joinedTitle = titleTokens.join("");
  const joinedFile = fileTokens.join("");
  if (joinedTitle !== "" && joinedFile.startsWith(joinedTitle)) {
    return { matched: true, score: titleTokens.length * 2 };
  }
  return { matched: false, score: 0 };
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nonNegativeInt(value: unknown): number {
  let n: number | null = null;
  if (typeof value === "number" && Number.isFinite(value)) {
    n = Math.trunc(value);
  } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed)) n = parsed;
  }
  if (n === null || n < 0) return 0;
  return Math.min(n, Number.MAX_SAFE_INTEGER);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function pluginNameOf(raw: Record<string, unknown>): string | null {
  const candidates = [raw.pluginName, raw.engineName];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim() !== "") {
      return candidate.trim();
    }
  }
  return null;
}

/**
 * Hard-filter results by title tokens, boost year/season matches, sort by
 * season tier (when any result carries the chosen season marker), score,
 * seeders, leechers (all descending), and cap at MAX_RESULTS rows.
 */
export function filterAndRank(
  results: unknown,
  options: MatchOptions,
): RankedResult[] {
  if (!Array.isArray(results)) return [];
  const titleTokens = significantTokens(options?.title);
  const yearToken =
    typeof options?.year === "number" && Number.isInteger(options.year)
      ? String(options.year)
      : null;
  const season =
    typeof options?.season === "number" && Number.isInteger(options.season)
      ? options.season
      : null;
  const episode =
    typeof options?.episode === "number" && Number.isInteger(options.episode) && options.episode >= 0
      ? options.episode
      : null;

  const candidates: Candidate[] = [];
  for (const item of results) {
    const raw = asRecord(item);
    if (!raw) continue;
    const fileName = stringField(raw.fileName);
    const fileTokens = tokenize(fileName);
    const match = matchTitleTokens(titleTokens, fileTokens, fileName);
    if (!match.matched) continue;

    let episodeMatched = false;
    if (episode !== null) {
      const markers = episodeMarkersIn(fileName);
      if (markers.length > 0) {
        const matchesTarget = markers.some(
          (mk) => mk.episode === episode && (season === null || mk.season === season),
        );
        if (!matchesTarget) continue;
        episodeMatched = true;
      }
    }

    const yearMatched =
      yearToken !== null && fileTokens.includes(yearToken);
    const seasonMatched =
      season !== null && hasSeasonMarker(fileName, season);

    const row: RankedResult = {
      fileName,
      sizeBytes: nonNegativeInt(raw.fileSize ?? raw.size ?? raw.sizeBytes),
      seeders: nonNegativeInt(raw.nbSeeders ?? raw.seeders),
      leechers: nonNegativeInt(raw.nbLeechers ?? raw.leechers),
      siteUrl: stringField(raw.siteUrl),
      descrLink: stringField(raw.descrLink),
      fileUrl: stringField(raw.fileUrl),
      pluginName: pluginNameOf(raw),
      score: 0,
    };
    candidates.push({
      row,
      titleStrength: match.score,
      yearMatched,
      seasonMatched,
      episodeMatched,
    });
  }

  const anySeasonMarker =
    season !== null && candidates.some((candidate) => candidate.seasonMatched);

  // Encode the ordering hierarchy in the single `score` field:
  // episode match (when requested) and season-presence tier dominate,
  // then title-match strength, then season/year match, then seeders/leechers.
  for (const candidate of candidates) {
    const seasonTier = anySeasonMarker && candidate.seasonMatched ? 1 : 0;
    const strength = Math.min(candidate.titleStrength, 1_000_000);
    candidate.row.score =
      (candidate.episodeMatched ? 2 : seasonTier) * 1_000_000_000_000 +
      strength * 10_000 +
      (candidate.seasonMatched ? 10 : 0) +
      (candidate.yearMatched ? 5 : 0);
  }

  candidates.sort((a, b) => {
    if (b.row.score !== a.row.score) return b.row.score - a.row.score;
    if (b.row.seeders !== a.row.seeders) return b.row.seeders - a.row.seeders;
    if (b.row.leechers !== a.row.leechers) return b.row.leechers - a.row.leechers;
    if (a.row.fileName < b.row.fileName) return -1;
    if (a.row.fileName > b.row.fileName) return 1;
    return 0;
  });

  return candidates.slice(0, MAX_RESULTS).map((candidate) => candidate.row);
}
