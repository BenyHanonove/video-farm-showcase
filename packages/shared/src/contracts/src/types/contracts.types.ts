// External schema validation library
import type { z } from "zod";

// Shared JSON value types
import type { JsonObject, JsonValue } from "@vf/shared/json/index";

// Global secondary index metadata for a typed DynamoDB table schema
export interface GsiDefinition {
  readonly name: string;
  readonly hashKey: string;
  readonly rangeKey?: string;
}

// Declarative schema binding a DynamoDB table's keys, GSIs, and Zod record validator
export interface DynamoTableSchema<
  TRecordSchema extends z.ZodTypeAny,
  TKey extends Record<string, string>,
> {
  readonly logicalName: string;
  readonly hashKey: keyof TKey & string;
  readonly rangeKey?: keyof TKey & string;
  readonly gsis?: readonly GsiDefinition[];
  readonly ttlAttribute?: string;
  readonly recordSchema: TRecordSchema;
  readonly buildKey: (key: TKey) => Record<string, string>;
}

// Stage and execution context types shared across all layers
export type Stage = "dev" | "live";

export interface RequestContext {
  requestId: string;
  ownerId: string;
  stage: Stage;
  callerIp?: string;
}

// Inbound envelope passed between layer Lambdas
export interface LayerRequest<P = JsonObject> {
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
  details?: JsonValue;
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
    payload: JsonValue | object,
    ctx: RequestContext,
    attemptTimeoutMs?: number,
  ): Promise<LayerResponse<Res>>;
}

export interface LayerClient {
  call<Res>(op: string, payload: JsonValue | object): Promise<LayerResponse<Res>>;
}

// Layer operation payload value
export type LayerPayload = JsonValue | object;

// Single layer operation handler signature
export type OpHandler<P = LayerPayload, R = LayerPayload | void | undefined> = (
  payload: P,
  ctx: RequestContext,
) => Promise<LayerResponse<R>>;

// Map of operation names to their handlers
export type LayerRegistry = Record<string, OpHandler<LayerPayload, LayerPayload | void | undefined>>;
