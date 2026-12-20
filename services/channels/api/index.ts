// Shared env keys, stage resolver, and stage type
import { EnvKey, requireStage, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered channels HTTP route definitions
import { channelsRoutes } from "@vf/channels/api/routes/routes";

// Create the API layer handler accepting both HTTP requests and EventBridge async jobs
export const createChannelsApiHandler = createHttpRouter({
  routes: channelsRoutes,
  jobDetailType: "channels.job.requested",
  allowedRoles: [UserRole.Admin],
});

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]channels-api
export const handler = createChannelsApiHandler(invoker, stage);
