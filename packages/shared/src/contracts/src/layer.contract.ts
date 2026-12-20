// Shared JSON value types
import type { JsonValue } from "@vf/shared/json/index";

// Internal layer contract types
import type {
  DomainErrorType,
  LayerError,
  LayerResponse,
} from "@vf/shared/contracts/src/types/contracts.types";

// Build a successful layer response
export function ok<R>(data: R): LayerResponse<R> {
  return { ok: true, data };
}

// Build an in-band failed layer response
export function err(
  type: DomainErrorType,
  message: string,
  details?: JsonValue,
): { ok: false; error: LayerError } {
  return details !== undefined
    ? { ok: false, error: { type, message, details } }
    : { ok: false, error: { type, message } };
}
