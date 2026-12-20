// Shared layer contract and JSON value types
import type { DomainErrorType } from "@vf/shared/contracts/index";
import type { JsonValue } from "@vf/shared/json/index";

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
