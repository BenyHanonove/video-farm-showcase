export type Stage = "dev" | "live";

export interface RequestContext {
  requestId: string;
  ownerId: string;
  stage: Stage;
  callerIp?: string;
}

export interface LayerRequest<P = unknown> {
  op: string;
  payload: P;
  ctx: RequestContext;
}

export type DomainErrorType =
  | "NotFound"
  | "Forbidden"
  | "AlreadyExists"
  | "Conflict"
  | "Validation"
  | "Policy"
  | "Upstream";

export interface LayerError {
  type: DomainErrorType;
  message: string;
  details?: unknown;
}

export type LayerResponse<R> =
  | { ok: true; data: R }
  | { ok: false; error: LayerError };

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

export function ok<R>(data: R): LayerResponse<R> {
  return { ok: true, data };
}

export function err(
  type: DomainErrorType,
  message: string,
  details?: unknown,
): { ok: false; error: LayerError } {
  return details !== undefined
    ? { ok: false, error: { type, message, details } }
    : { ok: false, error: { type, message } };
}
