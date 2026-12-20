// Internal JSON types
import type { JsonValue } from "@vf/shared/json/src/types/json.types";

// Parse a raw JSON string into a typed JsonValue (throws SyntaxError on invalid JSON)
export function parseJsonValue(raw: string): JsonValue {
  return JSON.parse(raw) as JsonValue;
}

// Parse LLM output as JSON, stripping markdown fences or extracting an embedded object/array
export function parseModelJson(raw: string): JsonValue {
  let cleaned = raw.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\s*\n?/, "").replace(/\n?\s*```\s*$/, "").trim();
  }
  if (cleaned.length === 0) {
    throw new SyntaxError("Empty model JSON response");
  }

  try {
    return JSON.parse(cleaned) as JsonValue;
  } catch {
    // Fallback: extract substring from first '{' or '[' to its matching last '}' or ']'
  }

  const objStart = cleaned.indexOf("{");
  const arrStart = cleaned.indexOf("[");
  const candidates: Array<[number, number]> = [];

  if (objStart !== -1 && (arrStart === -1 || objStart < arrStart)) {
    candidates.push([objStart, cleaned.lastIndexOf("}")]);
    if (arrStart !== -1) candidates.push([arrStart, cleaned.lastIndexOf("]")]);
  } else {
    if (arrStart !== -1) candidates.push([arrStart, cleaned.lastIndexOf("]")]);
    if (objStart !== -1) candidates.push([objStart, cleaned.lastIndexOf("}")]);
  }

  for (const [start, end] of candidates) {
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as JsonValue;
      } catch {
        // Try next candidate pair
      }
    }
  }

  throw new SyntaxError("Model response did not contain valid JSON");
}

// Convert a caught or structured error value into an Error instance
export function toError(caught: Error | JsonValue | undefined): Error {
  if (caught instanceof Error) {
    return caught;
  }
  if (typeof caught === "string") {
    return new Error(caught);
  }
  return new Error(JSON.stringify(caught) ?? "Unknown error");
}
