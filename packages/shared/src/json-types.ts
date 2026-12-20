// Strict JSON-compatible value types used across all layers (no unknown/any)
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { [key: string]: JsonValue | undefined };
export type JsonArray = JsonValue[];

// Values accepted by structured logging helpers
export type LoggableValue =
  | JsonPrimitive
  | Error
  | bigint
  | undefined
  | LoggableValue[]
  | { [key: string]: LoggableValue };
export type LogMeta = { [key: string]: LoggableValue };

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
