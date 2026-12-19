// Shared layer contract types
import type { DomainErrorType } from "@vf/shared/layer-contract";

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
};

// Typed exception for structured domain failures
export class DomainException extends Error {
  readonly type: DomainErrorType;
  readonly details?: unknown;

  constructor(type: DomainErrorType, message: string, details?: unknown) {
    super(message);
    this.name = "DomainException";
    this.type = type;
    this.details = details;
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
