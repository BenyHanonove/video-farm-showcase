// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual youtube HTTP routes
import { channelMetricsGetRoute } from "@vf/youtube/api/routes/src/channelMetrics.get";
import { healthGetRoute } from "@vf/youtube/api/routes/src/health.get";
import { insightsSummaryGetRoute } from "@vf/youtube/api/routes/src/insightsSummary.get";
import { videoMetricsGetRoute } from "@vf/youtube/api/routes/src/videoMetrics.get";
import { youtubeLinkDeleteRoute } from "@vf/youtube/api/routes/src/youtubeLink.delete";
import { youtubeLinkPostRoute } from "@vf/youtube/api/routes/src/youtubeLink.post";
import { youtubeLinksGetRoute } from "@vf/youtube/api/routes/src/youtubeLinks.get";
import { youtubeOauthCallbackGetRoute } from "@vf/youtube/api/routes/src/youtubeOauthCallback.get";
import { youtubeSyncPostRoute } from "@vf/youtube/api/routes/src/youtubeSync.post";

// Ordered list of all HTTP routes for the youtube service
export const youtubeRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  youtubeOauthCallbackGetRoute,
  youtubeLinksGetRoute,
  youtubeLinkPostRoute,
  youtubeLinkDeleteRoute,
  youtubeSyncPostRoute,
  channelMetricsGetRoute,
  videoMetricsGetRoute,
  insightsSummaryGetRoute,
];
