// External AWS Lambda types and HTTP status codes
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Shared env keys, logger, stage resolver, and contracts
import { EnvKey, logger, requireStage, type Invoker, type JsonObject, type Stage } from "@vf/shared";

// Runtime HTTP router factory, job envelope parser, response helper, and Lambda invoker
import {
  BACKGROUND_ATTEMPT_TIMEOUT_MS,
  createHttpRouter,
  LambdaInvoker,
  parseJobEnvelope,
  toHttpResponse,
  UserRole,
  type JobEventEnvelope,
} from "@vf/runtime";

// Registered channels HTTP route definitions
import { channelsRoutes } from "@vf/channels/api/routes/routes";

const ALLOWED_JOB_OPS: ReadonlySet<string> = new Set([
  "channels.job.generateBible",
  "channels.job.reviseBible",
]);

const httpRouter = createHttpRouter({
  routes: channelsRoutes,
  allowedRoles: [UserRole.Admin],
});

// Create the API layer handler accepting both HTTP requests and validated EventBridge async jobs
export function createChannelsApiHandler(invoker: Invoker, stage: Stage) {
  const handleHttp = httpRouter(invoker, stage);

  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer | JobEventEnvelope | JsonObject,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    const parsed = parseJobEnvelope(event, {
      service: "channels",
      allowedOps: ALLOWED_JOB_OPS,
      stage,
    });
    if (parsed.kind === "rejected") {
      logger.warn("Rejected job envelope", { reason: parsed.reason });
      return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.reason, null);
    }
    if (parsed.kind === "job") {
      const res = await invoker.call(
        "application",
        parsed.job.op,
        (parsed.job.payload ?? {}) as object,
        parsed.job.ctx,
        BACKGROUND_ATTEMPT_TIMEOUT_MS,
      );
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: parsed.job.op, type: res.error.type });
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return toHttpResponse(StatusCodes.OK, "Job completed", null);
    }

    return handleHttp(event as APIGatewayProxyEventV2WithJWTAuthorizer);
  };
}

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]channels-api
export const handler = createChannelsApiHandler(invoker, stage);
