// Shared domain error category type
import type { DomainErrorType } from "@vf/shared/contracts/index";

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
