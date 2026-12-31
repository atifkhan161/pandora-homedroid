import { AppError, ValidationError } from "./errors.ts";
import type { FetchLike } from "./http.ts";
import { TtlCache } from "./cache.ts";

export const TMDB_BASE_URL = "https://api.themoviedb.org";
export const TMDB_LIST_TTL_MS = 5 * 60 * 1000;
export const TMDB_DETAILS_TTL_MS = 5 * 60 * 1000;
export const TMDB_GENRES_TTL_MS = 60 * 60 * 1000;
export const TMDB_TIMEOUT_MS = 8000;
export const TMDB_MAX_PAGE = 500;
export const TMDB_MAX_RETRIES = 2;
export const TMDB_RETRY_BASE_DELAY_MS = 300;
export const TMDB_RETRY_MAX_DELAY_MS = 2000;

export type MediaType = "movie" | "tv";
export type SearchType = MediaType | "person";

export const MOVIE_FILTERS = {
  "trending-day": "/3/trending/movie/day",
  "trending-week": "/3/trending/movie/week",
  popular: "/3/movie/popular",
  "top-rated": "/3/movie/top_rated",
  "now-playing": "/3/movie/now_playing",
  upcoming: "/3/movie/upcoming",
  discover: "/3/discover/movie",
} as const;

export const TV_FILTERS = {
  "trending-day": "/3/trending/tv/day",
  "trending-week": "/3/trending/tv/week",
  popular: "/3/tv/popular",
  "top-rated": "/3/tv/top_rated",
  "on-the-air": "/3/tv/on_the_air",
  "airing-today": "/3/tv/airing_today",
  discover: "/3/discover/tv",
} as const;

export type MovieFilter = keyof typeof MOVIE_FILTERS;
export type TvFilter = keyof typeof TV_FILTERS;

export const MOVIE_DISCOVER_SORTS = [
  "popularity.desc",
  "vote_average.desc",
  "primary_release_date.desc",
] as const;

export const TV_DISCOVER_SORTS = [
  "popularity.desc",
  "vote_average.desc",
  "first_air_date.desc",
] as const;

export const MOVIE_DISCOVER_PARAMS = [
  "page",
  "with_genres",
  "primary_release_year",
  "vote_average.gte",
  "sort_by",
  "with_runtime.lte",
  "with_original_language",
  "without_genres",
  "with_watch_providers",
  "watch_region",
] as const;

export const TV_DISCOVER_PARAMS = [
  "page",
  "with_genres",
  "first_air_date_year",
  "vote_average.gte",
  "sort_by",
  "with_runtime.lte",
  "with_original_language",
  "without_genres",
  "with_watch_providers",
  "watch_region",
] as const;

export interface TmdbAuth {
  headers: Record<string, string>;
  params: Record<string, string>;
}

export interface UpstreamRequest {
  path: string;
  params: Record<string, string>;
}

export interface TmdbCard {
  id: number;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  year: number | null;
  rating: number | null;
  overview: string;
}

export interface TmdbListResponse {
  page: number;
  totalPages: number;
  totalResults: number;
  results: TmdbCard[];
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export interface TmdbCastMember {
  id: number;
  name: string;
  character: string;
  profilePath: string | null;
  order: number;
}

export interface TmdbSeason {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  airDate: string | null;
  posterPath: string | null;
}

export interface TmdbExternalIds {
  imdbId: string | null;
  tvdbId: number | null;
}

export interface TmdbVideo {
  key: string;
  site: string;
  type: string;
  name: string;
}

export interface TmdbEpisode {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  runtime: number | null;
  stillPath: string | null;
}

export interface TmdbPersonCredit {
  mediaType: MediaType;
  id: number;
  title: string;
  posterPath: string | null;
  year: number | null;
  releaseDate: string | null;
  rating: number;
  popularity: number;
  character: string;
  episodeCount: number | null;
}

export interface TmdbPersonCrewCredit {
  mediaType: MediaType;
  id: number;
  title: string;
  posterPath: string | null;
  year: number | null;
  releaseDate: string | null;
  rating: number;
  popularity: number;
  jobs: string[];
  departments: string[];
  episodeCount: number | null;
}

export interface TmdbPersonKnownFor {
  id: number;
  mediaType: MediaType;
  title: string;
  year: number | null;
  posterPath: string | null;
  rating: number | null;
}

export interface TmdbPersonSearchItem {
  id: number;
  name: string;
  profilePath: string | null;
  knownForDepartment: string;
  popularity: number;
  knownFor: TmdbPersonKnownFor[];
}

export interface TmdbPersonSearchResponse {
  page: number;
  totalPages: number;
  totalResults: number;
  results: TmdbPersonSearchItem[];
}

export interface TmdbPerson {
  id: number;
  name: string;
  biography: string;
  knownForDepartment: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  profilePath: string | null;
  popularity: number;
  credits: TmdbPersonCredit[];
  crewCredits: TmdbPersonCrewCredit[];
}

export interface TmdbCollectionSummary {
  id: number;
  name: string;
  posterPath: string | null;
  backdropPath: string | null;
}

export interface TmdbCollection extends TmdbCollectionSummary {
  overview: string;
  parts: TmdbCard[];
}

export interface TmdbNextEpisode {
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  airDate: string | null;
}

export interface TmdbProviderItem {
  id: number;
  name: string;
  logoPath: string | null;
}

export interface TmdbWatchProviders {
  region: string;
  link: string | null;
  flatrate: TmdbProviderItem[];
  rent: TmdbProviderItem[];
  buy: TmdbProviderItem[];
}

export interface TmdbDetails extends TmdbCard {
  mediaType: MediaType;
  runtime: number | null;
  genres: TmdbGenre[];
  cast: TmdbCastMember[];
  externalIds: TmdbExternalIds;
  seasons: TmdbSeason[];
  videos: TmdbVideo[];
  releaseDate: string | null;
  collection: TmdbCollectionSummary | null;
  nextEpisodeToAir: TmdbNextEpisode | null;
}

export class TmdbNotConfiguredError extends AppError {
  constructor() {
    super(
      "tmdb_not_configured",
      "TMDB credential is not configured. Add a TMDB API key or Read Access Token in Settings.",
      503,
    );
  }
}

export class TmdbError extends AppError {
  constructor(code: string, message: string, status = 502) {
    super(code, message, status);
  }
}

export function isMediaType(value: unknown): value is MediaType {
  return value === "movie" || value === "tv";
}

export function isSearchType(value: unknown): value is SearchType {
  return value === "movie" || value === "tv" || value === "person";
}

function assertMediaType(value: unknown): asserts value is MediaType {
  if (!isMediaType(value)) {
    throw new ValidationError('type must be "movie" or "tv"');
  }
}

function assertSearchType(value: unknown): asserts value is SearchType {
  if (!isSearchType(value)) {
    throw new ValidationError('type must be "movie", "tv", or "person"');
  }
}

export function tmdbAuth(credential: string): TmdbAuth {
  if (typeof credential !== "string" || credential.trim() === "") {
    throw new TmdbNotConfiguredError();
  }
  const token = credential.trim();
  if (token.startsWith("eyJ")) {
    return {
      headers: { Authorization: `Bearer ${token}` },
      params: {},
    };
  }
  return {
    headers: {},
    params: { api_key: token },
  };
}

function paramString(raw: unknown, name: string): string {
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== "string") {
    throw new ValidationError(`${name} must be a string`);
  }
  return raw.trim();
}

export function normalizePage(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return 1;
  const str = paramString(raw, "page");
  if (str === "") return 1;
  if (!/^\d+$/.test(str)) {
    throw new ValidationError("page must be a positive integer");
  }
  const value = Number(str);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ValidationError("page must be a positive integer");
  }
  return Math.min(value, TMDB_MAX_PAGE);
}

function validateDiscoverValue(
  type: MediaType,
  key: string,
  raw: unknown,
): string {
  const value = paramString(raw, key);
  if (value === "") {
    throw new ValidationError(`${key} must not be empty`);
  }

  switch (key) {
    case "with_genres": {
      if (!/^\d+(?:,\d+)*$/.test(value) || value.length > 500) {
        throw new ValidationError("with_genres must be comma-separated genre ids");
      }
      for (const part of value.split(",")) {
        const id = Number(part);
        if (!Number.isSafeInteger(id) || id < 1) {
          throw new ValidationError("with_genres must be comma-separated genre ids");
        }
      }
      return value;
    }
    case "primary_release_year":
    case "first_air_date_year": {
      if (!/^\d{4}$/.test(value)) {
        throw new ValidationError(`${key} must be a four-digit year`);
      }
      const year = Number(value);
      if (year < 1870 || year > 2100) {
        throw new ValidationError(`${key} must be between 1870 and 2100`);
      }
      return value;
    }
    case "vote_average.gte": {
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) {
        throw new ValidationError("vote_average.gte must be a number from 0 to 10");
      }
      const rating = Number(value);
      if (!Number.isFinite(rating) || rating < 0 || rating > 10) {
        throw new ValidationError("vote_average.gte must be a number from 0 to 10");
      }
      return value;
    }
    case "sort_by": {
      const allowed: readonly string[] =
        type === "movie" ? MOVIE_DISCOVER_SORTS : TV_DISCOVER_SORTS;
      if (!allowed.includes(value)) {
        throw new ValidationError(
          `sort_by must be one of: ${allowed.join(", ")}`,
        );
      }
      return value;
    }
    case "with_runtime.lte": {
      if (!/^\d+$/.test(value)) {
        throw new ValidationError("with_runtime.lte must be an integer between 15 and 600");
      }
      const rt = Number(value);
      if (!Number.isInteger(rt) || rt < 15 || rt > 600) {
        throw new ValidationError("with_runtime.lte must be between 15 and 600");
      }
      return String(rt);
    }
    case "with_original_language": {
      if (!/^[a-z]{2}$/.test(value)) {
        throw new ValidationError("with_original_language must be a 2-letter lowercase ISO code");
      }
      return value;
    }
    case "without_genres":
    case "with_watch_providers": {
      if (!/^\d+(?:,\d+)*$/.test(value) || value.length > 500) {
        throw new ValidationError(`${key} must be comma-separated positive ids`);
      }
      for (const part of value.split(",")) {
        const id = Number(part);
        if (!Number.isSafeInteger(id) || id < 1) {
          throw new ValidationError(`${key} must be comma-separated positive ids`);
        }
      }
      return value;
    }
    case "watch_region": {
      if (!/^[A-Z]{2}$/.test(value)) {
        throw new ValidationError("watch_region must be a 2-letter uppercase ISO code");
      }
      return value;
    }
    default:
      throw new ValidationError(`Query parameter "${key}" is not allowed`);
  }
}

export function listPath(
  type: MediaType,
  filter: string,
  params: Record<string, string | number | undefined> = {},
): UpstreamRequest {
  assertMediaType(type);
  if (typeof filter !== "string") {
    throw new ValidationError("filter must be a string");
  }
  const filters: Record<string, string> = type === "movie" ? MOVIE_FILTERS : TV_FILTERS;
  if (!Object.prototype.hasOwnProperty.call(filters, filter)) {
    throw new ValidationError(`Unknown ${type} filter: ${filter}`);
  }
  const path = filters[filter]!;
  const input = params ?? {};
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new ValidationError("params must be an object");
  }

  const out: Record<string, string> = {
    page: String(normalizePage(input.page)),
  };

  if (filter === "discover") {
    const allowed: readonly string[] =
      type === "movie" ? MOVIE_DISCOVER_PARAMS : TV_DISCOVER_PARAMS;
    for (const [key, value] of Object.entries(input)) {
      if (key === "page" || value === undefined) continue;
      if (!allowed.includes(key)) {
        throw new ValidationError(
          `Query parameter "${key}" is not allowed for ${type} discover`,
        );
      }
      out[key] = validateDiscoverValue(type, key, value);
    }
  } else {
    for (const [key, value] of Object.entries(input)) {
      if (key === "page" || value === undefined) continue;
      throw new ValidationError(
        `Query parameter "${key}" is not allowed for ${type} ${filter}`,
      );
    }
  }

  return { path, params: out };
}

export function searchPath(
  type: SearchType,
  query: string,
  page: string | number = 1,
): UpstreamRequest {
  assertSearchType(type);
  if (typeof query !== "string") {
    throw new ValidationError("query must be a string");
  }
  const trimmed = query.trim();
  if (trimmed === "") {
    throw new ValidationError("query is required");
  }
  if (trimmed.length > 200) {
    throw new ValidationError("query must be 200 characters or fewer");
  }
  const params: Record<string, string> = {
    query: trimmed,
    page: String(normalizePage(page)),
  };
  if (type === "person") {
    params.include_adult = "false";
  }
  return {
    path: `/3/search/${type}`,
    params,
  };
}

export function detailPath(
  type: MediaType,
  id: string | number,
): UpstreamRequest {
  assertMediaType(type);
  let idString: string;
  if (typeof id === "number") {
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new ValidationError(`${type} id must be a positive integer`);
    }
    idString = String(id);
  } else if (typeof id === "string") {
    const trimmed = id.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new ValidationError(`${type} id must be a positive integer`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new ValidationError(`${type} id must be a positive integer`);
    }
    idString = String(parsed);
  } else {
    throw new ValidationError(`${type} id must be a positive integer`);
  }
  return {
    path: `/3/${type}/${idString}`,
    params: { append_to_response: "credits,external_ids,videos" },
  };
}

export function genresPath(type: MediaType): UpstreamRequest {
  assertMediaType(type);
  return { path: `/3/genre/${type}/list`, params: {} };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim() === "" ? null : value;
}

function yearFromDate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})(?:-|$)/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  if (!Number.isInteger(year) || year < 1 || year > 9999) return null;
  return year;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const n = Math.trunc(value);
  if (n < 0) return 0;
  return Math.min(n, Number.MAX_SAFE_INTEGER);
}

function reportedPage(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  const n = Math.trunc(value);
  if (n < 1) return 1;
  return Math.min(n, TMDB_MAX_PAGE);
}

export function normalizeCard(raw: unknown, type: MediaType): TmdbCard {
  assertMediaType(type);
  const obj = asRecord(raw);
  const isTv = type === "tv";

  const titleCandidates = isTv
    ? [obj.name, obj.title, obj.original_name, obj.original_title]
    : [obj.title, obj.name, obj.original_title, obj.original_name];
  let title = "";
  for (const candidate of titleCandidates) {
    const value = nonEmptyString(candidate);
    if (value !== null) {
      title = value;
      break;
    }
  }

  const date = isTv ? obj.first_air_date : obj.release_date;
  const idValue = obj.id;
  const id =
    typeof idValue === "number" && Number.isFinite(idValue)
      ? Math.trunc(idValue)
      : 0;

  return {
    id,
    title,
    posterPath: nonEmptyString(obj.poster_path),
    backdropPath: nonEmptyString(obj.backdrop_path),
    year: yearFromDate(date),
    rating: finiteNumber(obj.vote_average),
    overview: typeof obj.overview === "string" ? obj.overview : "",
  };
}

export function normalizeList(raw: unknown, type: MediaType): TmdbListResponse {
  assertMediaType(type);
  const obj = asRecord(raw);
  const rawResults = Array.isArray(obj.results) ? obj.results : [];
  return {
    page: reportedPage(obj.page),
    totalPages: Math.min(nonNegativeInt(obj.total_pages), TMDB_MAX_PAGE),
    totalResults: nonNegativeInt(obj.total_results),
    results: rawResults.map((item) => normalizeCard(item, type)),
  };
}

export function normalizeGenres(raw: unknown): { genres: TmdbGenre[] } {
  const obj = asRecord(raw);
  const rawGenres = Array.isArray(obj.genres) ? obj.genres : [];
  const genres: TmdbGenre[] = [];
  for (const item of rawGenres) {
    const entry = asRecord(item);
    if (
      typeof entry.id === "number" &&
      Number.isFinite(entry.id) &&
      typeof entry.name === "string"
    ) {
      genres.push({ id: Math.trunc(entry.id), name: entry.name });
    }
  }
  return { genres };
}

export function normalizeDetails(
  raw: unknown,
  type: MediaType,
): TmdbDetails {
  assertMediaType(type);
  const obj = asRecord(raw);
  const card = normalizeCard(raw, type);

  let runtime: number | null = null;
  if (type === "movie") {
    const value = finiteNumber(obj.runtime);
    if (value !== null && value >= 0) runtime = value;
  } else {
    const list = Array.isArray(obj.episode_run_time) ? obj.episode_run_time : [];
    for (const item of list) {
      const value = finiteNumber(item);
      if (value !== null && value >= 0) {
        runtime = value;
        break;
      }
    }
    if (runtime === null) {
      const value = finiteNumber(obj.runtime);
      if (value !== null && value >= 0) runtime = value;
    }
  }

  const genres = normalizeGenres({ genres: obj.genres }).genres;

  const credits = asRecord(obj.credits);
  const rawCast = Array.isArray(credits.cast) ? credits.cast : [];
  const cast: TmdbCastMember[] = rawCast.map((item) => {
    const entry = asRecord(item);
    const idValue = finiteNumber(entry.id);
    const orderValue = finiteNumber(entry.order);
    return {
      id: idValue === null ? 0 : Math.trunc(idValue),
      name: typeof entry.name === "string" ? entry.name : "",
      character: typeof entry.character === "string" ? entry.character : "",
      profilePath: nonEmptyString(entry.profile_path),
      order: orderValue === null ? 0 : Math.trunc(orderValue),
    };
  });

  const external = asRecord(obj.external_ids);
  const tvdbValue = finiteNumber(external.tvdb_id);
  const externalIds: TmdbExternalIds = {
    imdbId: nonEmptyString(external.imdb_id),
    tvdbId: tvdbValue === null ? null : Math.trunc(tvdbValue),
  };

  const videosObj = asRecord(obj.videos);
  const rawVideos = Array.isArray(videosObj.results) ? videosObj.results : [];
  const videos: TmdbVideo[] = [];
  for (const item of rawVideos) {
    const entry = asRecord(item);
    const key = nonEmptyString(entry.key);
    if (key === null) continue;
    videos.push({
      key,
      site: typeof entry.site === "string" ? entry.site : "",
      type: typeof entry.type === "string" ? entry.type : "",
      name: typeof entry.name === "string" ? entry.name : "",
    });
  }

  const rawSeasons = Array.isArray(obj.seasons) ? obj.seasons : [];
  const seasons: TmdbSeason[] = rawSeasons.map((item) => {
    const entry = asRecord(item);
    const seasonValue = finiteNumber(entry.season_number);
    const episodeValue = finiteNumber(entry.episode_count);
    return {
      seasonNumber: seasonValue === null ? 0 : Math.trunc(seasonValue),
      name: typeof entry.name === "string" ? entry.name : "",
      episodeCount: episodeValue === null ? 0 : Math.trunc(episodeValue),
      airDate: nonEmptyString(entry.air_date),
      posterPath: nonEmptyString(entry.poster_path),
    };
  });

  const rawCol = asRecord(obj.belongs_to_collection);
  const colId = finiteNumber(rawCol.id);
  const collection: TmdbCollectionSummary | null =
    type === "movie" && colId !== null && colId > 0
      ? {
          id: Math.trunc(colId),
          name: typeof rawCol.name === "string" && rawCol.name.trim() ? rawCol.name.trim() : "Collection",
          posterPath: nonEmptyString(rawCol.poster_path),
          backdropPath: nonEmptyString(rawCol.backdrop_path),
        }
      : null;

  const rawNext = asRecord(obj.next_episode_to_air);
  const nextEpNum = finiteNumber(rawNext.episode_number);
  const nextSeasonNum = finiteNumber(rawNext.season_number);
  const nextEpisodeToAir: TmdbNextEpisode | null =
    type === "tv" && nextEpNum !== null
      ? {
          seasonNumber: nextSeasonNum !== null ? Math.trunc(nextSeasonNum) : 0,
          episodeNumber: Math.trunc(nextEpNum),
          name: typeof rawNext.name === "string" ? rawNext.name.trim() : "",
          airDate: nonEmptyString(rawNext.air_date),
        }
      : null;

  const releaseDate =
    type === "tv"
      ? nonEmptyString(obj.first_air_date)
      : nonEmptyString(obj.release_date);

  return {
    ...card,
    mediaType: type,
    runtime,
    genres,
    cast,
    externalIds,
    seasons,
    videos,
    releaseDate,
    collection,
    nextEpisodeToAir,
  };
}

function normalizeProviderList(raw: unknown): TmdbProviderItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: TmdbProviderItem[] = [];
  for (const item of raw) {
    const entry = asRecord(item);
    const idRaw = finiteNumber(entry.provider_id);
    if (idRaw === null || idRaw <= 0) continue;
    const id = Math.trunc(idRaw);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name:
        typeof entry.provider_name === "string" && entry.provider_name.trim()
          ? entry.provider_name.trim()
          : `Provider ${id}`,
      logoPath: nonEmptyString(entry.logo_path),
    });
  }
  return out;
}

export function normalizeWatchProviders(
  raw: unknown,
  regionInput = "US",
): TmdbWatchProviders {
  const upper = String(regionInput ?? "US").trim().toUpperCase();
  const region = /^[A-Z]{2}$/.test(upper) ? upper : "US";
  const obj = asRecord(raw);
  const results = asRecord(obj.results);
  const bucket = asRecord(results[region]);
  const link = nonEmptyString(bucket.link);
  return {
    region,
    link: link && /^https:\/\//i.test(link) ? link : null,
    flatrate: normalizeProviderList(bucket.flatrate),
    rent: normalizeProviderList(bucket.rent),
    buy: normalizeProviderList(bucket.buy),
  };
}

export function normalizeCollection(raw: unknown): TmdbCollection {
  const obj = asRecord(raw);
  const idRaw = finiteNumber(obj.id);
  const rawParts = Array.isArray(obj.parts) ? obj.parts : [];
  const partsWithDate = rawParts
    .map((part) => {
      const p = asRecord(part);
      return {
        card: normalizeCard(part, "movie"),
        releaseDate: nonEmptyString(p.release_date),
      };
    })
    .filter((entry) => entry.card.id > 0);
  partsWithDate.sort((a, b) => {
    if (a.releaseDate && b.releaseDate) {
      return a.releaseDate.localeCompare(b.releaseDate);
    }
    if (a.releaseDate) return -1;
    if (b.releaseDate) return 1;
    return a.card.id - b.card.id;
  });

  return {
    id: idRaw !== null && idRaw > 0 ? Math.trunc(idRaw) : 0,
    name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "Collection",
    overview: typeof obj.overview === "string" ? obj.overview.trim() : "",
    posterPath: nonEmptyString(obj.poster_path),
    backdropPath: nonEmptyString(obj.backdrop_path),
    parts: partsWithDate.map((entry) => entry.card),
  };
}

export function normalizeEpisodes(raw: unknown): TmdbEpisode[] {
  const obj = asRecord(raw);
  const list = Array.isArray(obj.episodes) ? obj.episodes : [];
  const seen = new Set<number>();
  const out: TmdbEpisode[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = asRecord(item);
    const numRaw = finiteNumber(entry.episode_number);
    if (numRaw === null || numRaw < 0) continue;
    const episodeNumber = Math.trunc(numRaw);
    if (seen.has(episodeNumber)) continue;
    seen.add(episodeNumber);
    const nameRaw = typeof entry.name === "string" ? entry.name.trim() : "";
    const runtimeRaw = finiteNumber(entry.runtime);
    out.push({
      episodeNumber,
      name: nameRaw || `Episode ${episodeNumber}`,
      overview: typeof entry.overview === "string" ? entry.overview.trim() : "",
      airDate: nonEmptyString(entry.air_date),
      runtime: runtimeRaw !== null && runtimeRaw >= 0 ? Math.trunc(runtimeRaw) : null,
      stillPath: nonEmptyString(entry.still_path),
    });
  }
  out.sort((a, b) => a.episodeNumber - b.episodeNumber);
  return out;
}

function nonNegativeEpisodeCount(value: unknown): number | null {
  const raw = finiteNumber(value);
  if (raw === null || raw < 0) return null;
  const n = Math.trunc(raw);
  return Number.isSafeInteger(n) ? n : null;
}

function comparePersonCredits(
  a: { popularity: number; year: number | null; title: string },
  b: { popularity: number; year: number | null; title: string },
): number {
  if (b.popularity !== a.popularity) return b.popularity - a.popularity;
  if (a.year !== null && b.year !== null && b.year !== a.year) return b.year - a.year;
  if (a.year !== null && b.year === null) return -1;
  if (a.year === null && b.year !== null) return 1;
  return a.title.localeCompare(b.title);
}

export function normalizePersonSearchItem(raw: unknown): TmdbPersonSearchItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = asRecord(raw);
  const idRaw = finiteNumber(obj.id);
  if (idRaw === null || !Number.isSafeInteger(Math.trunc(idRaw)) || Math.trunc(idRaw) <= 0) {
    return null;
  }
  const id = Math.trunc(idRaw);
  const popRaw = finiteNumber(obj.popularity);
  const rawKnownFor = Array.isArray(obj.known_for) ? obj.known_for : [];
  const knownFor: TmdbPersonKnownFor[] = [];
  for (const item of rawKnownFor) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = asRecord(item);
    const mediaType = entry.media_type === "tv" ? "tv" : entry.media_type === "movie" ? "movie" : null;
    const kidRaw = finiteNumber(entry.id);
    if (!mediaType || kidRaw === null || !Number.isSafeInteger(Math.trunc(kidRaw)) || Math.trunc(kidRaw) <= 0) {
      continue;
    }
    const dateStr =
      mediaType === "tv"
        ? nonEmptyString(entry.first_air_date)
        : nonEmptyString(entry.release_date);
    const title =
      (mediaType === "tv"
        ? nonEmptyString(entry.name) ?? nonEmptyString(entry.title)
        : nonEmptyString(entry.title) ?? nonEmptyString(entry.name)) ??
      nonEmptyString(entry.original_title) ??
      nonEmptyString(entry.original_name) ??
      "Untitled";
    knownFor.push({
      id: Math.trunc(kidRaw),
      mediaType,
      title,
      year: yearFromDate(dateStr),
      posterPath: nonEmptyString(entry.poster_path),
      rating: finiteNumber(entry.vote_average),
    });
  }

  return {
    id,
    name: nonEmptyString(obj.name) ?? nonEmptyString(obj.original_name) ?? "Unknown",
    profilePath: nonEmptyString(obj.profile_path),
    knownForDepartment:
      typeof obj.known_for_department === "string" ? obj.known_for_department.trim() : "",
    popularity: popRaw !== null && popRaw >= 0 ? popRaw : 0,
    knownFor,
  };
}

export function normalizePersonSearchResponse(raw: unknown): TmdbPersonSearchResponse {
  const obj = asRecord(raw);
  const rawResults = Array.isArray(obj.results) ? obj.results : [];
  const results: TmdbPersonSearchItem[] = [];
  for (const item of rawResults) {
    const normalized = normalizePersonSearchItem(item);
    if (normalized) results.push(normalized);
  }
  return {
    page: reportedPage(obj.page),
    totalPages: Math.min(nonNegativeInt(obj.total_pages), TMDB_MAX_PAGE),
    totalResults: nonNegativeInt(obj.total_results),
    results,
  };
}

export function normalizePerson(raw: unknown): TmdbPerson {
  const obj = asRecord(raw);
  const idRaw = finiteNumber(obj.id);
  const popPerson = finiteNumber(obj.popularity);
  const combined = asRecord(obj.combined_credits);

  const rawCast = Array.isArray(combined.cast) ? combined.cast : [];
  const seenCast = new Set<string>();
  const credits: TmdbPersonCredit[] = [];
  for (const item of rawCast) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = asRecord(item);
    const mediaType = entry.media_type === "tv" ? "tv" : entry.media_type === "movie" ? "movie" : null;
    const cidRaw = finiteNumber(entry.id);
    if (!mediaType || cidRaw === null || cidRaw <= 0) continue;
    const id = Math.trunc(cidRaw);
    const key = `${mediaType}:${id}`;
    if (seenCast.has(key)) continue;
    seenCast.add(key);
    const releaseDate =
      mediaType === "tv"
        ? nonEmptyString(entry.first_air_date)
        : nonEmptyString(entry.release_date);
    const ratingRaw = finiteNumber(entry.vote_average);
    const popRaw = finiteNumber(entry.popularity);
    credits.push({
      mediaType,
      id,
      title:
        (typeof entry.title === "string" && entry.title.trim()) ||
        (typeof entry.name === "string" && entry.name.trim()) ||
        "Untitled",
      posterPath: nonEmptyString(entry.poster_path),
      year: yearFromDate(releaseDate),
      releaseDate,
      rating: ratingRaw !== null && ratingRaw >= 0 ? ratingRaw : 0,
      popularity: popRaw !== null && popRaw >= 0 ? popRaw : 0,
      character: typeof entry.character === "string" ? entry.character.trim() : "",
      episodeCount: nonNegativeEpisodeCount(entry.episode_count),
    });
  }
  credits.sort(comparePersonCredits);

  const rawCrew = Array.isArray(combined.crew) ? combined.crew : [];
  const crewByKey = new Map<string, TmdbPersonCrewCredit>();
  for (const item of rawCrew) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = asRecord(item);
    const mediaType = entry.media_type === "tv" ? "tv" : entry.media_type === "movie" ? "movie" : null;
    const cidRaw = finiteNumber(entry.id);
    if (!mediaType || cidRaw === null || cidRaw <= 0) continue;
    const id = Math.trunc(cidRaw);
    const key = `${mediaType}:${id}`;
    const job = typeof entry.job === "string" ? entry.job.trim() : "";
    const department = typeof entry.department === "string" ? entry.department.trim() : "";
    const existing = crewByKey.get(key);
    if (existing) {
      if (job && !existing.jobs.includes(job)) existing.jobs.push(job);
      if (department && !existing.departments.includes(department)) {
        existing.departments.push(department);
      }
      const epCount = nonNegativeEpisodeCount(entry.episode_count);
      if (epCount !== null && (existing.episodeCount === null || epCount > existing.episodeCount)) {
        existing.episodeCount = epCount;
      }
      continue;
    }
    const releaseDate =
      mediaType === "tv"
        ? nonEmptyString(entry.first_air_date)
        : nonEmptyString(entry.release_date);
    const ratingRaw = finiteNumber(entry.vote_average);
    const popRaw = finiteNumber(entry.popularity);
    crewByKey.set(key, {
      mediaType,
      id,
      title:
        (typeof entry.title === "string" && entry.title.trim()) ||
        (typeof entry.name === "string" && entry.name.trim()) ||
        "Untitled",
      posterPath: nonEmptyString(entry.poster_path),
      year: yearFromDate(releaseDate),
      releaseDate,
      rating: ratingRaw !== null && ratingRaw >= 0 ? ratingRaw : 0,
      popularity: popRaw !== null && popRaw >= 0 ? popRaw : 0,
      jobs: job ? [job] : [],
      departments: department ? [department] : [],
      episodeCount: nonNegativeEpisodeCount(entry.episode_count),
    });
  }
  const crewCredits: TmdbPersonCrewCredit[] = [...crewByKey.values()].map((item) => ({
    ...item,
    jobs: [...item.jobs].sort((a, b) => a.localeCompare(b)),
    departments: [...item.departments].sort((a, b) => a.localeCompare(b)),
  }));
  crewCredits.sort(comparePersonCredits);

  return {
    id: idRaw !== null && idRaw > 0 ? Math.trunc(idRaw) : 0,
    name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "Unknown",
    biography: typeof obj.biography === "string" ? obj.biography.trim() : "",
    knownForDepartment:
      typeof obj.known_for_department === "string" ? obj.known_for_department.trim() : "",
    birthday: nonEmptyString(obj.birthday),
    deathday: nonEmptyString(obj.deathday),
    placeOfBirth: nonEmptyString(obj.place_of_birth),
    profilePath: nonEmptyString(obj.profile_path),
    popularity: popPerson !== null && popPerson >= 0 ? popPerson : 0,
    credits,
    crewCredits,
  };
}

function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}:${value.length}`;
}

function isTimeoutLike(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("name" in err)) return false;
  const name = (err as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

export interface TmdbRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

function positiveNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function nonNegativeNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function retryCountOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    return undefined;
  }
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function retryDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  retryAfterMs: number | undefined,
  random: () => number,
): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const half = exponential / 2;
  const raw = random();
  const unit = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  const jittered = Math.floor(half + unit * (exponential - half));
  if (
    retryAfterMs !== undefined &&
    Number.isFinite(retryAfterMs) &&
    retryAfterMs > 0
  ) {
    return Math.min(maxDelayMs, Math.max(jittered, Math.ceil(retryAfterMs)));
  }
  return jittered;
}

async function drainResponseBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // body may already be consumed or locked; nothing to release
  }
}

async function readResponseText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function isTmdbJsonErrorBody(bodyText: string): boolean {
  if (bodyText.trim() === "") return false;
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return false;
    }
    const obj = parsed as Record<string, unknown>;
    return (
      typeof obj.status_code === "number" ||
      typeof obj.status_message === "string" ||
      obj.success === false
    );
  } catch {
    return false;
  }
}

interface TmdbAttemptSuccess {
  ok: true;
  data: unknown;
}

interface TmdbAttemptFailure {
  ok: false;
  retryable: boolean;
  retryAfterMs?: number;
  error: TmdbError;
}

type TmdbAttemptResult = TmdbAttemptSuccess | TmdbAttemptFailure;

export interface TmdbRequestOptions extends TmdbRetryOptions {
  fetchImpl: FetchLike;
}

/**
 * Perform one allowlisted TMDB GET with bounded retries for transient
 * failures (network errors, timeouts, 5xx, 429, HTML/CloudFront 403 blocks and
 * malformed 2xx bodies). Credential errors (401, TMDB JSON 403), 404 and other
 * 4xx responses are never retried.
 */
export async function fetchTmdbJson(
  req: UpstreamRequest,
  credential: string,
  options: TmdbRequestOptions,
): Promise<unknown> {
  const auth = tmdbAuth(credential);
  const url = new URL(req.path, TMDB_BASE_URL);
  for (const [key, value] of Object.entries(req.params)) {
    url.searchParams.set(key, value);
  }
  for (const [key, value] of Object.entries(auth.params)) {
    url.searchParams.set(key, value);
  }

  const timeoutMs = positiveNumberOr(options.timeoutMs, TMDB_TIMEOUT_MS);
  const maxRetries = retryCountOr(options.maxRetries, TMDB_MAX_RETRIES);
  const baseDelayMs = nonNegativeNumberOr(
    options.retryBaseDelayMs,
    TMDB_RETRY_BASE_DELAY_MS,
  );
  const maxDelayMs = Math.max(
    baseDelayMs,
    nonNegativeNumberOr(options.retryMaxDelayMs, TMDB_RETRY_MAX_DELAY_MS),
  );
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  const attemptOnce = async (): Promise<TmdbAttemptResult> => {
    let res: Response;
    try {
      res = await options.fetchImpl(url.toString(), {
        method: "GET",
        headers: { accept: "application/json", ...auth.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (isTimeoutLike(err)) {
        return {
          ok: false,
          retryable: true,
          error: new TmdbError(
            "tmdb_unreachable",
            "TMDB request timed out. Check the server's network connection and try again.",
            502,
          ),
        };
      }
      return {
        ok: false,
        retryable: true,
        error: new TmdbError(
          "tmdb_unreachable",
          "Could not reach TMDB. Check the server's network connection and try again.",
          502,
        ),
      };
    }

    if (res.status === 401) {
      await drainResponseBody(res);
      return {
        ok: false,
        retryable: false,
        error: new TmdbError(
          "tmdb_auth_failed",
          `TMDB rejected the credential (HTTP ${res.status}). Check the API key or Read Access Token in Settings.`,
          401,
        ),
      };
    }
    if (res.status === 403) {
      const bodyText = await readResponseText(res);
      if (isTmdbJsonErrorBody(bodyText)) {
        return {
          ok: false,
          retryable: false,
          error: new TmdbError(
            "tmdb_auth_failed",
            `TMDB rejected the credential (HTTP ${res.status}). Check the API key or Read Access Token in Settings.`,
            401,
          ),
        };
      }
      return {
        ok: false,
        retryable: true,
        error: new TmdbError(
          "tmdb_error",
          "TMDB's CDN temporarily refused the request (HTTP 403). This is a transient block, not a credential problem; try again.",
          502,
        ),
      };
    }
    if (res.status === 404) {
      await drainResponseBody(res);
      return {
        ok: false,
        retryable: false,
        error: new TmdbError(
          "tmdb_not_found",
          "TMDB could not find that title (HTTP 404).",
          404,
        ),
      };
    }
    if (res.status === 429) {
      const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
      await drainResponseBody(res);
      return {
        ok: false,
        retryable: true,
        retryAfterMs,
        error: new TmdbError(
          "tmdb_error",
          "TMDB rate limit reached (HTTP 429). Try again in a moment.",
          502,
        ),
      };
    }
    if (!res.ok) {
      await drainResponseBody(res);
      return {
        ok: false,
        retryable: res.status >= 500 && res.status <= 599,
        error: new TmdbError(
          "tmdb_error",
          `TMDB returned HTTP ${res.status}.`,
          502,
        ),
      };
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return {
        ok: false,
        retryable: true,
        error: new TmdbError(
          "tmdb_error",
          "TMDB returned an invalid response.",
          502,
        ),
      };
    }
    if (data === null || typeof data !== "object") {
      return {
        ok: false,
        retryable: true,
        error: new TmdbError(
          "tmdb_error",
          "TMDB returned an invalid response.",
          502,
        ),
      };
    }
    return { ok: true, data };
  };

  for (let attempt = 0; ; attempt += 1) {
    const result = await attemptOnce();
    if (result.ok) return result.data;
    if (!result.retryable || attempt >= maxRetries) throw result.error;
    const delay = retryDelayMs(
      attempt,
      baseDelayMs,
      maxDelayMs,
      result.retryAfterMs,
      random,
    );
    if (delay > 0) await sleep(delay);
  }
}

export interface TmdbClientOptions extends TmdbRetryOptions {
  credential?: string;
  fetchImpl?: FetchLike;
  cache?: TtlCache<unknown>;
}

function parsePositiveInt(value: unknown, name: string): number {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!/^\d+$/.test(raw)) {
    throw new ValidationError(`${name} must be a positive integer`);
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new ValidationError(`${name} must be a positive integer`);
  }
  return num;
}

export class TmdbClient {
  private readonly credential?: string;
  private readonly fetchImpl: FetchLike;
  private readonly cache: TtlCache<unknown>;
  private readonly retry: TmdbRetryOptions;

  constructor(options: TmdbClientOptions = {}) {
    this.credential = options.credential;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.cache = options.cache ?? new TtlCache<unknown>();
    this.retry = {
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries,
      retryBaseDelayMs: options.retryBaseDelayMs,
      retryMaxDelayMs: options.retryMaxDelayMs,
      sleep: options.sleep,
      random: options.random,
    };
  }

  private requireCredential(): string {
    const token =
      typeof this.credential === "string" ? this.credential.trim() : "";
    if (token === "") throw new TmdbNotConfiguredError();
    return token;
  }

  private cacheKey(req: UpstreamRequest, credential: string): string {
    const params = new URLSearchParams();
    for (const key of Object.keys(req.params).sort()) {
      params.set(key, req.params[key]!);
    }
    return `${fingerprint(credential)}|${req.path}?${params.toString()}`;
  }

  private async getJson(
    req: UpstreamRequest,
    credential: string,
  ): Promise<unknown> {
    return await fetchTmdbJson(req, credential, {
      ...this.retry,
      fetchImpl: this.fetchImpl,
    });
  }

  private async cached<T>(
    req: UpstreamRequest,
    ttlMs: number,
    normalize: (raw: unknown) => T,
  ): Promise<T> {
    const credential = this.requireCredential();
    const key = this.cacheKey(req, credential);
    const cachedValue = this.cache.get(key);
    if (cachedValue !== undefined) return cachedValue as T;
    const data = await this.getJson(req, credential);
    const value = normalize(data);
    this.cache.set(key, value, ttlMs);
    return value;
  }

  async list(
    type: MediaType,
    filter: string,
    params: Record<string, string | number | undefined> = {},
  ): Promise<TmdbListResponse> {
    const req = listPath(type, filter, params);
    return await this.cached(req, TMDB_LIST_TTL_MS, (raw) =>
      normalizeList(raw, type),
    );
  }

  async search(
    type: MediaType,
    query: string,
    page?: string | number,
  ): Promise<TmdbListResponse>;
  async search(
    type: "person",
    query: string,
    page?: string | number,
  ): Promise<TmdbPersonSearchResponse>;
  async search(
    type: SearchType,
    query: string,
    page?: string | number,
  ): Promise<TmdbListResponse | TmdbPersonSearchResponse>;
  async search(
    type: SearchType,
    query: string,
    page: string | number = 1,
  ): Promise<TmdbListResponse | TmdbPersonSearchResponse> {
    const req = searchPath(type, query, page);
    if (type === "person") {
      return await this.cached(req, TMDB_LIST_TTL_MS, normalizePersonSearchResponse);
    }
    return await this.cached(req, TMDB_LIST_TTL_MS, (raw) =>
      normalizeList(raw, type),
    );
  }

  async details(type: MediaType, id: string | number): Promise<TmdbDetails> {
    const req = detailPath(type, id);
    return await this.cached(req, TMDB_DETAILS_TTL_MS, (raw) =>
      normalizeDetails(raw, type),
    );
  }

  async genres(type: MediaType): Promise<{ genres: TmdbGenre[] }> {
    const req = genresPath(type);
    return await this.cached(req, TMDB_GENRES_TTL_MS, normalizeGenres);
  }

  async recommendations(type: MediaType, id: string | number): Promise<TmdbListResponse> {
    assertMediaType(type);
    const validId = parsePositiveInt(id, "id");
    const req: UpstreamRequest = {
      path: `/3/${type}/${validId}/recommendations`,
      params: { page: "1" },
    };
    return await this.cached(req, TMDB_LIST_TTL_MS, (raw) =>
      normalizeList(raw, type),
    );
  }

  async season(
    tvId: string | number,
    seasonNumber: string | number,
  ): Promise<{ seasonNumber: number; episodes: TmdbEpisode[] }> {
    const validId = parsePositiveInt(tvId, "id");
    const rawSeason = typeof seasonNumber === "number" ? String(seasonNumber) : String(seasonNumber ?? "").trim();
    if (!/^\d+$/.test(rawSeason)) {
      throw new ValidationError("seasonNumber must be a non-negative integer");
    }
    const num = Number(rawSeason);
    if (!Number.isSafeInteger(num) || num < 0 || num > 1000) {
      throw new ValidationError("seasonNumber must be a non-negative integer");
    }
    const req: UpstreamRequest = {
      path: `/3/tv/${validId}/season/${num}`,
      params: {},
    };
    return await this.cached(req, TMDB_DETAILS_TTL_MS, (raw) => ({
      seasonNumber: num,
      episodes: normalizeEpisodes(raw),
    }));
  }

  async person(id: string | number): Promise<TmdbPerson> {
    const validId = parsePositiveInt(id, "id");
    const req: UpstreamRequest = {
      path: `/3/person/${validId}`,
      params: { append_to_response: "combined_credits" },
    };
    return await this.cached(req, TMDB_DETAILS_TTL_MS, normalizePerson);
  }

  async watchProviders(
    type: MediaType,
    id: string | number,
    region = "US",
  ): Promise<TmdbWatchProviders> {
    assertMediaType(type);
    const validId = parsePositiveInt(id, "id");
    const upper = String(region ?? "US").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(upper)) {
      throw new ValidationError("region must be a 2-letter ISO code");
    }
    const req: UpstreamRequest = {
      path: `/3/${type}/${validId}/watch/providers`,
      params: {},
    };
    return await this.cached(req, TMDB_GENRES_TTL_MS, (raw) =>
      normalizeWatchProviders(raw, upper),
    );
  }

  async collection(id: string | number): Promise<TmdbCollection> {
    const validId = parsePositiveInt(id, "id");
    const req: UpstreamRequest = {
      path: `/3/collection/${validId}`,
      params: {},
    };
    return await this.cached(req, TMDB_DETAILS_TTL_MS, normalizeCollection);
  }
}
