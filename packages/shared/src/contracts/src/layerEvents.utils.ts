// Internal layer contract types
import type {
  Invoker,
  LayerResponse,
  RequestContext,
} from "@vf/shared/contracts/src/types/contracts.types";
import type { JsonObject, JsonValue } from "@vf/shared/json/index";

// Dispatch an asynchronous background job to the infrastructure jobs.dispatch op
export async function dispatchAsyncJob(
  invoker: Invoker,
  op: string,
  payload: JsonValue | object,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "jobs.dispatch", { op, payload, ctx }, ctx);
}

// Publish a domain event to the shared EventBridge bus via infrastructure events.publish
export async function publishEvent(
  invoker: Invoker,
  detailType: string,
  detail: JsonObject,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "events.publish", { detailType, detail }, ctx);
}
