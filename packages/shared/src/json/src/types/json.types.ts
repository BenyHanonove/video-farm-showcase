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
