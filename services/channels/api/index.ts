// External AWS Lambda types and HTTP status codes
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Shared env keys, logger, stage resolver, and contracts
import { EnvKey, logger, requireStage, type Invoker, type JsonObject, type Stage } from "@vf/shared";

// Runtime HTTP router factory, response helper, and Lambda invoker
import {
  createHttpRouter,
  LambdaInvoker,
  toHttpResponse,
  UserRole,
  type JobEventEnvelope,
} from "@vf/runtime";

// Registered channels HTTP route definitions
import { channelsRoutes } from "@vf/channels/api/routes/routes";

const httpRouter = createHttpRouter({
  routes: channelsRoutes,
  allowedRoles: [UserRole.Admin],
});

// Create the API layer handler accepting both HTTP requests and EventBridge async jobs
export function createChannelsApiHandler(invoker: Invoker, stage: Stage) {
  const handleHttp = httpRouter(invoker, stage);

  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer | JobEventEnvelope | JsonObject,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    const job = event as JobEventEnvelope;
    if (job["detail-type"] === "channels.job.requested" && job.detail?.op && job.detail?.ctx) {
      const res = await invoker.call(
        "application",
        job.detail.op,
        (job.detail.payload ?? {}) as object,
        job.detail.ctx,
      );
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: job.detail.op, type: res.error.type });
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
