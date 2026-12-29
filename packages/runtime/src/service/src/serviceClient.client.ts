// External schema validation library
import type { z } from "zod";

// Shared layer contract, service map and JSON types
import {
  err,
  SERVICE_CALLS,
  type JsonObject,
  type LayerResponse,
  type RequestContext,
  type ServiceName,
  type Stage,
} from "@vf/shared";

// Lambda invoker with idempotency-aware retries
import { LambdaInvoker } from "@vf/runtime/lambda/src/lambdaInvoker.client";
import type { LambdaSendClient } from "@vf/runtime/lambda/src/types/lambda.types";

// The function of another service to invoke
export interface ServiceTarget {
  owner: ServiceName;
  fn: string;
  stage: Stage;
  // Wait per attempt, for callers shorter than the paid-work default
  attemptTimeoutMs?: number;
}

// Every listed op is safe to retry except the render request, which starts paid machine work
const IDEMPOTENT_SERVICE_OPS: ReadonlySet<string> = new Set(
  SERVICE_CALLS.flatMap((call) => call.ops).filter((op) => op !== "render.request"),
);

// Deployed name of a service function: vf-<svc>-<fn>, with vf-dev- on dev
export function serviceFunctionName(stage: Stage, owner: ServiceName, fn: string): string {
  return stage === "live" ? `vf-${owner}-${fn}` : `vf-${stage}-${owner}-${fn}`;
}

// Invoke another service's function and accept only a reply matching the contract
export async function callService<T>(
  client: LambdaSendClient | undefined,
  target: ServiceTarget,
  op: string,
  payload: JsonObject,
  ctx: RequestContext,
  schema: z.ZodType<T>,
): Promise<LayerResponse<T>> {
  const functionName = serviceFunctionName(target.stage, target.owner, target.fn);
  const invoker = new LambdaInvoker(client, { application: functionName }, {
    idempotentOps: IDEMPOTENT_SERVICE_OPS,
    hideCalleeDetail: true,
    attemptTimeoutMs: target.attemptTimeoutMs,
  });
  const reply = await invoker.call<T>("application", op, payload, ctx);

  // Reply values may be secrets, so the failure message never repeats them
  const invalid = err("Upstream", `Invalid reply from ${target.owner}-${target.fn} for ${op}`);
  if (typeof reply !== "object" || reply === null) return invalid;
  if (reply.ok === false) return reply.error ? reply : invalid;
  if (reply.ok !== true) return invalid;
  const parsed = schema.safeParse(reply.data);
  return parsed.success ? { ok: true, data: parsed.data } : invalid;
}
