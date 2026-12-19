// Stage and execution context types shared across all layers
export type Stage = "dev" | "live";

export interface RequestContext {
  requestId: string;
  ownerId: string;
  stage: Stage;
  callerIp?: string;
}

// Inbound envelope passed between layer Lambdas
export interface LayerRequest<P = unknown> {
  op: string;
  payload: P;
  ctx: RequestContext;
}

// Allowed in-band domain error categories
export type DomainErrorType =
  | "NotFound"
  | "Forbidden"
  | "AlreadyExists"
  | "Conflict"
  | "Validation"
  | "Policy"
  | "Upstream"
  | "NotImplemented";

export interface LayerError {
  type: DomainErrorType;
  message: string;
  details?: unknown;
}

// Discriminated response returned by every layer handler
export type LayerResponse<R> =
  | { ok: true; data: R }
  | { ok: false; error: LayerError };

// Target layer names that an invoker can address
export type LayerTarget = "application" | "infrastructure" | "domain";

export interface Invoker {
  call<Res>(
    target: LayerTarget,
    op: string,
    payload: unknown,
    ctx: RequestContext,
  ): Promise<LayerResponse<Res>>;
}

export interface LayerClient {
  call<Res>(op: string, payload: unknown): Promise<LayerResponse<Res>>;
}

// Build a successful layer response
export function ok<R>(data: R): LayerResponse<R> {
  return { ok: true, data };
}

// Build an in-band failed layer response
export function err(
  type: DomainErrorType,
  message: string,
  details?: unknown,
): { ok: false; error: LayerError } {
  return details !== undefined
    ? { ok: false, error: { type, message, details } }
    : { ok: false, error: { type, message } };
}
