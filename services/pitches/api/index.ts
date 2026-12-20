// Shared env keys, stage resolver, and stage type
import { EnvKey, requireStage, type Stage } from "@vf/shared";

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

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]pitches-api
export const handler = createPitchesApiHandler(invoker, stage);
