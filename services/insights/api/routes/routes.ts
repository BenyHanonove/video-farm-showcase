// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual insights HTTP routes
import { healthGetRoute } from "@vf/insights/api/routes/src/health.get";
import { channelMetricsGetRoute } from "@vf/insights/api/routes/src/channelMetrics.get";
import { insightsSummaryGetRoute } from "@vf/insights/api/routes/src/insightsSummary.get";
import { videoMetricsGetRoute } from "@vf/insights/api/routes/src/videoMetrics.get";
import { youtubeLinkDeleteRoute } from "@vf/insights/api/routes/src/youtubeLink.delete";
import { youtubeLinkPostRoute } from "@vf/insights/api/routes/src/youtubeLink.post";
import { youtubeOauthCallbackGetRoute } from "@vf/insights/api/routes/src/youtubeOauthCallback.get";
import { youtubeSyncPostRoute } from "@vf/insights/api/routes/src/youtubeSync.post";

// Ordered list of all HTTP routes for the insights service
export const insightsRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  youtubeOauthCallbackGetRoute,
  youtubeLinkPostRoute,
  youtubeLinkDeleteRoute,
  youtubeSyncPostRoute,
  channelMetricsGetRoute,
  videoMetricsGetRoute,
  insightsSummaryGetRoute,
];
