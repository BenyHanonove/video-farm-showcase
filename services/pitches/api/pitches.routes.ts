// Shared runtime HTTP router factory
import { createHttpRouter } from "@vf/runtime";

// Registered pitches HTTP route definitions
import { pitchesRoutes } from "@vf/pitches/api/routes/index";

// Create API layer handler for pitches HTTP routes and EventBridge async jobs
export const createPitchesApiHandler = createHttpRouter({
  routes: pitchesRoutes,
  jobDetailType: "pitches.job.requested",
  allowedRoles: ["ADMIN"],
});
