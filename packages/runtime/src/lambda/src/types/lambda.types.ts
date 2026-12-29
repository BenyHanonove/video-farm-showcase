// External AWS Lambda SDK command type
import type { InvokeCommand } from "@aws-sdk/client-lambda";

// Shared layer contract and JSON types
import type { JsonValue, LayerResponse, LayerTarget, RequestContext } from "@vf/shared";

// Configuration options for LambdaInvoker retry/timeout behavior
export interface LambdaInvokerOptions {
  attemptTimeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  idempotentOps?: ReadonlySet<string>;
  // Keep the callee's error text and reply bytes out of the logs (the reply may carry secrets)
  hideCalleeDetail?: boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

// Minimal Lambda send interface for testability
export interface LambdaSendClient {
  send(
    command: InvokeCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<{
    FunctionError?: string;
    Payload?: Uint8Array;
  }>;
}

// Map of layer target names to Lambda ARNs
export type TargetArnMap = Partial<Record<LayerTarget, string>>;

// Layer operation payload value
export type LayerPayload = JsonValue | object;

// Single layer operation handler signature
export type OpHandler<P = LayerPayload, R = LayerPayload | void | undefined> = (
  payload: P,
  ctx: RequestContext,
) => Promise<LayerResponse<R>>;

// Map of operation names to their handlers
export type LayerRegistry = Record<string, OpHandler<LayerPayload, LayerPayload | void | undefined>>;
