// Shared env keys and stage type
import { EnvKey, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered pitches HTTP route definitions
import { pitchesRoutes } from "@vf/pitches/api/routes/routes";

// Create API layer handler for pitches HTTP routes and EventBridge async jobs
export const createPitchesApiHandler = createHttpRouter({
  routes: pitchesRoutes,
  jobDetailType: "pitches.job.requested",
  allowedRoles: [UserRole.Admin],
});

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();
const stage: Stage = process.env[EnvKey.Stage] === "live" ? "live" : "dev";

// Composition root for vf-[dev-]pitches-api
export const handler = createPitchesApiHandler(invoker, stage);
