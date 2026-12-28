// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual production HTTP routes
import { healthGetRoute } from "@vf/production/api/routes/src/health.get";
import { costsGetRoute } from "@vf/production/api/routes/src/costs.get";
import { renderFleetGetRoute } from "@vf/production/api/routes/src/renderFleet.get";
import { videoGetRoute } from "@vf/production/api/routes/src/video.get";
import { videoApprovePostRoute } from "@vf/production/api/routes/src/videoApprove.post";
import { videoArchivePostRoute } from "@vf/production/api/routes/src/videoArchive.post";
import { videoChangesPostRoute } from "@vf/production/api/routes/src/videoChanges.post";
import { videoMarkPublishedPostRoute } from "@vf/production/api/routes/src/videoMarkPublished.post";
import { videoRejectPostRoute } from "@vf/production/api/routes/src/videoReject.post";
import { videoRetryPostRoute } from "@vf/production/api/routes/src/videoRetry.post";
import { videosGetRoute } from "@vf/production/api/routes/src/videos.get";

// Ordered list of all HTTP routes for the production service
export const productionRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  videosGetRoute,
  costsGetRoute,
  renderFleetGetRoute,
  videoRetryPostRoute,
  videoApprovePostRoute,
  videoChangesPostRoute,
  videoRejectPostRoute,
  videoMarkPublishedPostRoute,
  videoArchivePostRoute,
  videoGetRoute,
];
