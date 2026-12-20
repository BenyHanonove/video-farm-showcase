// Shared runtime HTTP router factory
import { createHttpRouter } from "@vf/runtime";

// Registered channels HTTP route definitions
import { channelsRoutes } from "@vf/channels/api/routes/index";

// Create the API layer handler accepting both HTTP requests and EventBridge async jobs
export const createChannelsApiHandler = createHttpRouter({
  routes: channelsRoutes,
  jobDetailType: "channels.job.requested",
  allowedRoles: ["ADMIN"],
});
