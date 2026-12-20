// Internal JSON types
import type { JsonValue } from "@vf/shared/json/src/types/json.types";

// Parse a raw JSON string into a typed JsonValue (throws SyntaxError on invalid JSON)
export function parseJsonValue(raw: string): JsonValue {
  return JSON.parse(raw) as JsonValue;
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
