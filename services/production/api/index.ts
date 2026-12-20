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
  type Invoker,
  type JsonObject,
  type JsonValue,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime HTTP router, Lambda invoker, and response helpers
import { createHttpRouter, LambdaInvoker, toHttpResponse, UserRole } from "@vf/runtime";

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

function isPitchApprovedEvent(
  event: ProductionApiEvent,
): event is PitchApprovedEvent & {
  "detail-type": "pitch.approved";
  detail: NonNullable<PitchApprovedEvent["detail"]>;
} {
  return (
    "detail-type" in event &&
    event["detail-type"] === "pitch.approved" &&
    Boolean(event.detail?.channelId && event.detail?.pitchId)
  );
}

function isHttpEvent(
  event: ProductionApiEvent,
): event is APIGatewayProxyEventV2WithJWTAuthorizer {
  return "requestContext" in event && Boolean(event.requestContext?.http);
}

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
    // Handle Step Functions task invocations
    if (isStepTaskEvent(event)) {
      const res = await invoker.call<JsonValue>("application", event.op, event.payload ?? {}, event.ctx);
      if (!res.ok) {
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return { ok: true, data: res.data };
    }

    // Handle EventBridge pitch.approved event to start a build idempotently
    if (isPitchApprovedEvent(event)) {
      const ctx: RequestContext = {
        requestId: `eb-${event.detail.pitchId}`,
        ownerId: event.detail.ownerId ?? "system",
        stage,
      };
      const res = await invoker.call("application", "production.command.startBuild", event.detail, ctx);
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: "production.command.startBuild", type: res.error.type });
      }
      return toHttpResponse(
        res.ok ? StatusCodes.OK : StatusCodes.BAD_GATEWAY,
        res.ok ? "Build triggered" : res.error.message,
        res.ok ? res.data : null,
      );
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
