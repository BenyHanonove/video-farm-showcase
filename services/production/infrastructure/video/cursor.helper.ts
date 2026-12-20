// Shared JSON parser
import { parseJsonValue, type JsonValue } from "@vf/shared";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

// Encode a DynamoDB ExclusiveStartKey as an opaque base64url cursor
export function encodeCursor(key: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(key), "utf8").toString("base64url");
}

// Decode and validate a base64url pagination cursor (null when malformed)
export function decodeCursor(raw: string): Record<string, string | number> | null {
  if (!raw || raw.length > 2048 || !BASE64URL_RE.test(raw)) return null;
  let parsed: JsonValue;
  try {
    parsed = parseJsonValue(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed);
  if (entries.length === 0) return null;
  const out: Record<string, string | number> = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string" && typeof v !== "number") return null;
    out[k] = v;
  }
  return out;
}
