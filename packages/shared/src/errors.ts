import type { DomainErrorType } from "./layer-contract.js";

export interface ApiResponse<T> {
  message: string;
  data: T | null;
}

export const ERROR_HTTP_STATUS: Record<DomainErrorType, number> = {
  Validation: 400,
  Forbidden: 403,
  NotFound: 404,
  AlreadyExists: 409,
  Conflict: 409,
  Policy: 422,
  Upstream: 502,
};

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
