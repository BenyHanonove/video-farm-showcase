// Shared layer contract and JSON value types
import type { JsonValue } from "@vf/shared/json/index";
import type { DomainErrorType } from "@vf/shared/contracts/index";

// Standard HTTP API response wrapper
export interface ApiResponse<T> {
  message: string;
  data: T | null;
}

// Map domain error categories to HTTP status codes
export const ERROR_HTTP_STATUS: Record<DomainErrorType, number> = {
  Validation: 400,
  Forbidden: 403,
  NotFound: 404,
  AlreadyExists: 409,
  Conflict: 409,
  Policy: 422,
  Upstream: 502,
  NotImplemented: 501,
};

// Typed exception for structured domain failures
export class DomainException extends Error {
  readonly type: DomainErrorType;
  readonly details?: JsonValue;

  constructor(type: DomainErrorType, message: string, details?: JsonValue) {
    super(message);
    this.name = "DomainException";
    this.type = type;
    this.details = details;
  }
}

// Typed exception for unimplemented integrations or operations (HTTP 501)
export class NotImplementedError extends DomainException {
  readonly code = "NOT_IMPLEMENTED" as const;

  constructor(message = "Not implemented", details?: JsonValue) {
    super("NotImplemented", message, details);
    this.name = "NotImplementedError";
  }
}

// Typed exception for missing or invalid runtime configuration
export class ConfigError extends Error {
  readonly keys: string[];

  constructor(message: string, keys: string[] = []) {
    super(message);
    this.name = "ConfigError";
    this.keys = keys;
  }
}
