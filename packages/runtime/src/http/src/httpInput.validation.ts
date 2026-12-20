// Shared JSON types, parser, and ULID validator
import { isValidUlid, parseJsonValue, type JsonObject, type JsonValue } from "@vf/shared";

// Default 64 KiB cap for JSON request bodies
export const DEFAULT_MAX_BODY_BYTES = 65_536;

// Validation outcome returned by request-input helpers
export type InputResult<T> = { ok: true; value: T } | { ok: false; message: string };

// JSON body parse result compatible with both InputResult (value) and existing route callers (data)
export type JsonBodyResult =
  | { ok: true; value: JsonObject; data: JsonObject }
  | { ok: false; message: string };

// Safely parse a JSON object HTTP body with size limit (default 64 KiB)
export function parseJsonBody(
  body: string | undefined,
  opts?: { maxBytes?: number },
): JsonBodyResult {
  if (body === undefined || body.length === 0) {
    return { ok: true, value: {}, data: {} };
  }

  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (Buffer.byteLength(body, "utf8") > maxBytes) {
    return { ok: false, message: `Request body exceeds maximum size of ${maxBytes} bytes` };
  }

  if (body.trim().length === 0) {
    return { ok: true, value: {}, data: {} };
  }

  let parsed: JsonValue;
  try {
    parsed = parseJsonValue(body);
  } catch {
    return { ok: false, message: "Invalid JSON body" };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, message: "Request body must be a JSON object" };
  }

  return { ok: true, value: parsed, data: parsed };
}

// Merge parsed body with route path params so path params always win
export function mergePathParams<T extends JsonObject>(
  body: T,
  params: Record<string, string>,
): T & Record<string, string> {
  return { ...body, ...params };
}

// Parse a positive integer query limit bounded to 1..max (undefined uses default)
export function parseLimit(
  raw: string | undefined,
  opts: { default?: number; max: number },
): InputResult<number> {
  if (raw === undefined) {
    return { ok: true, value: opts.default ?? opts.max };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: `limit must be an integer between 1 and ${opts.max}` };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1 || value > opts.max) {
    return { ok: false, message: `limit must be an integer between 1 and ${opts.max}` };
  }
  return { ok: true, value };
}

// Validate a required optimistic-concurrency timestamp (finite positive safe integer)
export function requireTimestamp(value: JsonValue | undefined): InputResult<number> {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isSafeInteger(value) || value <= 0) {
    return { ok: false, message: "timestamp must be a positive integer" };
  }
  return { ok: true, value };
}

// Trim and validate a string field with length bounds
export function boundedString(
  value: JsonValue | undefined,
  field: string,
  opts: { min?: number; max: number },
): InputResult<string> {
  if (typeof value !== "string") {
    return { ok: false, message: `${field} must be a string` };
  }
  const trimmed = value.trim();
  const min = opts.min ?? 0;
  if (trimmed.length < min) {
    return { ok: false, message: `${field} must be at least ${min} characters` };
  }
  if (trimmed.length > opts.max) {
    return { ok: false, message: `${field} must be at most ${opts.max} characters` };
  }
  return { ok: true, value: trimmed };
}

// Decode a URL path segment and verify it is a valid ULID
export function pathId(raw: string | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return isValidUlid(decoded) ? decoded : null;
}
