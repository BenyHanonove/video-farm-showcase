// Shared env keys and stage type
import { EnvKey, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker } from "@vf/runtime";

// Registered channels HTTP route definitions
import { channelsRoutes } from "@vf/channels/api/routes/routes";

// Create the API layer handler accepting both HTTP requests and EventBridge async jobs
export const createChannelsApiHandler = createHttpRouter({
  routes: channelsRoutes,
  jobDetailType: "channels.job.requested",
  allowedRoles: ["ADMIN"],
});

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();
const stage: Stage = process.env[EnvKey.Stage] === "live" ? "live" : "dev";

// Composition root for vf-[dev-]channels-api
export const handler = createChannelsApiHandler(invoker, stage);
