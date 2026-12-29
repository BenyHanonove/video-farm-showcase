// Shared JSON and request context contracts
import type { JsonObject, JsonValue, RequestContext, ServiceName, Stage } from "@vf/shared";

// Supported service names for EventBridge job envelopes
// "production" and "insights" stay until those services are renamed to videos and youtube
export type JobServiceName = Exclude<ServiceName, "core"> | "production" | "insights";

// Validated job envelope ready for application-layer invocation
export interface JobEnvelope {
  op: string;
  payload: JsonValue | undefined;
  ctx: RequestContext;
}

// Discriminated outcome of parsing an incoming Lambda event as an async job
export type JobEnvelopeResult =
  | { kind: "not-a-job" }
  | { kind: "job"; job: JobEnvelope }
  | { kind: "rejected"; reason: string };

// Validation rules enforced per service API Lambda
export interface JobEnvelopeRules {
  service: JobServiceName;
  allowedOps: ReadonlySet<string>;
  stage: Stage;
}

// Check whether a value is a plain non-array JSON object
function isRecord(value: JsonValue | object | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Validate an EventBridge async job envelope against source, op allowlist, ctx, and stage rules
export function parseJobEnvelope(
  event: JsonValue | object | undefined,
  rules: JobEnvelopeRules,
): JobEnvelopeResult {
  if (!isRecord(event)) {
    return { kind: "not-a-job" };
  }

  const expectedDetailType = `${rules.service}.job.requested`;
  if (event["detail-type"] !== expectedDetailType) {
    return { kind: "not-a-job" };
  }

  const expectedSource = `vf.${rules.service}`;
  if (event.source !== expectedSource) {
    return { kind: "rejected", reason: `Unexpected job source (expected ${expectedSource})` };
  }

  if (!isRecord(event.detail)) {
    return { kind: "rejected", reason: "Missing or invalid job detail" };
  }

  const detail = event.detail;
  if (typeof detail.op !== "string" || !rules.allowedOps.has(detail.op)) {
    return { kind: "rejected", reason: "Job operation is not allowed" };
  }

  if (!isRecord(detail.ctx)) {
    return { kind: "rejected", reason: "Missing or invalid job context" };
  }

  const rawCtx = detail.ctx;
  if (typeof rawCtx.requestId !== "string" || rawCtx.requestId.trim().length === 0) {
    return { kind: "rejected", reason: "Job context missing requestId" };
  }

  if (typeof rawCtx.ownerId !== "string" || rawCtx.ownerId.trim().length === 0) {
    return { kind: "rejected", reason: "Job context missing ownerId" };
  }

  if (rawCtx.stage !== rules.stage) {
    return { kind: "rejected", reason: `Job context stage mismatch (expected ${rules.stage})` };
  }

  // Copy only canonical RequestContext fields so arbitrary caller keys are dropped
  const ctx: RequestContext = {
    requestId: rawCtx.requestId,
    ownerId: rawCtx.ownerId,
    stage: rules.stage,
  };

  return {
    kind: "job",
    job: {
      op: detail.op,
      payload: detail.payload,
      ctx,
    },
  };
}
