// External AWS Lambda types and HTTP status codes
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Shared env keys, logger, stage resolver, and types
import {
  EnvKey,
  logger,
  requireStage,
  VisualsSchema,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Production id validation
import { isSafeId } from "@vf/production/domain/keys.domain";

// Runtime HTTP router, Lambda invoker, and response helpers
import { BACKGROUND_ATTEMPT_TIMEOUT_MS, createHttpRouter, LambdaInvoker, parseJobEnvelope, toHttpResponse, UserRole } from "@vf/runtime";

// Registered production HTTP route definitions
import { productionRoutes } from "@vf/production/api/routes/routes";

interface PitchApprovedEvent {
  source?: string;
  "detail-type"?: string;
  detail?: {
    channelId: string;
    pitchId: string;
    revision?: number;
    ownerId?: string;
    visuals?: string;
  };
}

interface StepTaskEvent {
  op?: string;
  payload?: JsonValue;
  ctx?: RequestContext;
}

export type ProductionApiEvent =
  | APIGatewayProxyEventV2WithJWTAuthorizer
  | PitchApprovedEvent
  | StepTaskEvent;

function isStepTaskEvent(
  event: ProductionApiEvent,
): event is StepTaskEvent & { op: string; ctx: RequestContext } {
  return (
    "op" in event &&
    typeof event.op === "string" &&
    event.op.startsWith("production.step.") &&
    Boolean(event.ctx)
  );
}

// Strictly validated pitch.approved event: right source, ULID ids, no extra trust in the payload
function isPitchApprovedEvent(
  event: ProductionApiEvent,
): event is PitchApprovedEvent & {
  "detail-type": "pitch.approved";
  detail: { channelId: string; pitchId: string; ownerId?: string; visuals?: string };
} {
  if (!("detail-type" in event) || event["detail-type"] !== "pitch.approved") return false;
  const detail = event.detail;
  return Boolean(detail && typeof detail.channelId === "string" && typeof detail.pitchId === "string");
}

function isHttpEvent(
  event: ProductionApiEvent,
): event is APIGatewayProxyEventV2WithJWTAuthorizer {
  return "requestContext" in event && Boolean(event.requestContext?.http);
}

// Background jobs the API Lambda may run when EventBridge delivers production.job.requested
const ALLOWED_JOB_OPS: ReadonlySet<string> = new Set([
  "production.job.reviseMetadata",
  "production.job.archive",
  "production.job.chat",
  "production.job.chatThumbnail",
]);

const createProductionHttpHandler = createHttpRouter({
  routes: productionRoutes,
  allowedRoles: [UserRole.Admin],
});

// Create API layer handler accepting HTTP, EventBridge pitch.approved, and Step Functions tasks
export function createProductionApiHandler(invoker: Invoker, stage: Stage) {
  const httpHandler = createProductionHttpHandler(invoker, stage);

  return async (
    event: ProductionApiEvent,
  ): Promise<APIGatewayProxyStructuredResultV2 | JsonObject> => {
    // Handle validated EventBridge async jobs; failures throw so retry and the DLQ apply
    const job = parseJobEnvelope(event, { service: "production", allowedOps: ALLOWED_JOB_OPS, stage });
    if (job.kind === "rejected") {
      logger.warn("Rejected job envelope", { reason: job.reason });
      return toHttpResponse(StatusCodes.BAD_REQUEST, job.reason, null);
    }
    if (job.kind === "job") {
      const res = await invoker.call("application", job.job.op, (job.job.payload ?? {}) as object, job.job.ctx, BACKGROUND_ATTEMPT_TIMEOUT_MS);
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: job.job.op, type: res.error.type });
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return toHttpResponse(StatusCodes.OK, "Job completed", null);
    }

    // Handle Step Functions task invocations
    if (isStepTaskEvent(event)) {
      const res = await invoker.call<JsonValue>("application", event.op, event.payload ?? {}, event.ctx, BACKGROUND_ATTEMPT_TIMEOUT_MS);
      if (!res.ok) {
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return { ok: true, data: res.data };
    }

    // Handle EventBridge pitch.approved: validate, then start the build; failures throw so retry and the DLQ apply
    if (isPitchApprovedEvent(event)) {
      const { channelId, pitchId, ownerId } = event.detail;
      const visuals = VisualsSchema.optional().safeParse(event.detail.visuals);
      if (event.source !== "vf.pitches" || !isSafeId(channelId) || !isSafeId(pitchId) || !ownerId || !visuals.success) {
        logger.warn("Rejected pitch.approved event", { reason: "invalid source, ids, owner or visuals" });
        return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid pitch.approved event", null);
      }
      const ctx: RequestContext = { requestId: `eb-${pitchId}`, ownerId, stage };
      const res = await invoker.call("application", "production.command.startBuild", { channelId, pitchId, ...(visuals.data ? { visuals: visuals.data } : {}) }, ctx, BACKGROUND_ATTEMPT_TIMEOUT_MS);
      if (!res.ok) {
        // A pitch that is not (or no longer) approved, or clips without a video model, will not succeed; do not retry it
        if (res.error.type === "Conflict" || res.error.type === "NotFound" || res.error.type === "Validation") {
          logger.warn("pitch.approved ignored", { pitchId, type: res.error.type });
          return toHttpResponse(StatusCodes.OK, "Build not started", null);
        }
        logger.error(new Error(res.error.message), { op: "production.command.startBuild", type: res.error.type });
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return toHttpResponse(StatusCodes.OK, "Build triggered", res.data);
    }

    if (!isHttpEvent(event)) {
      return toHttpResponse(StatusCodes.BAD_REQUEST, "Unsupported event shape", null);
    }

    return httpHandler(event);
  };
}

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]production-api
export const handler = createProductionApiHandler(invoker, stage);
