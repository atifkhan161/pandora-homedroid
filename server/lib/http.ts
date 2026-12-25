import { ValidationError } from "./errors.ts";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export function jsonResponse(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
): Response {
  return jsonResponse({ error: { code, message } }, status);
}

/**
 * Validate a qBittorrent base URL: only http/https, never credentials.
 * Returns a normalized base URL without trailing slash, query or hash.
 */
export function guardBaseUrl(raw: string): string {
  if (typeof raw !== "string") {
    throw new ValidationError("URL must be a string");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ValidationError("URL is required");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ValidationError("URL is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ValidationError("URL must start with http:// or https://");
  }
  if (!url.hostname) {
    throw new ValidationError("URL must include a host");
  }
  url.username = "";
  url.password = "";
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${pathname}`;
}
