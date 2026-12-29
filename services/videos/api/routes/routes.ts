// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual production HTTP routes
import { healthGetRoute } from "@vf/videos/api/routes/src/health.get";
import { costsGetRoute } from "@vf/videos/api/routes/src/costs.get";
import { renderFleetGetRoute } from "@vf/videos/api/routes/src/renderFleet.get";
import { videoGetRoute } from "@vf/videos/api/routes/src/video.get";
import { videoApprovePostRoute } from "@vf/videos/api/routes/src/videoApprove.post";
import { videoArchivePostRoute } from "@vf/videos/api/routes/src/videoArchive.post";
import { videoChangesPostRoute } from "@vf/videos/api/routes/src/videoChanges.post";
import { videoChatGetRoute } from "@vf/videos/api/routes/src/videoChat.get";
import { videoChatPostRoute } from "@vf/videos/api/routes/src/videoChat.post";
import { videoChatApplyPostRoute } from "@vf/videos/api/routes/src/videoChatApply.post";
import { videoChatUndoPostRoute } from "@vf/videos/api/routes/src/videoChatUndo.post";
import { videoMarkPublishedPostRoute } from "@vf/videos/api/routes/src/videoMarkPublished.post";
import { videoRejectPostRoute } from "@vf/videos/api/routes/src/videoReject.post";
import { videoRerenderPostRoute } from "@vf/videos/api/routes/src/videoRerender.post";
import { videoRetryPostRoute } from "@vf/videos/api/routes/src/videoRetry.post";
import { videoScriptGetRoute } from "@vf/videos/api/routes/src/videoScript.get";
import { videoScriptPutRoute } from "@vf/videos/api/routes/src/videoScript.put";
import { videoScriptApprovePostRoute } from "@vf/videos/api/routes/src/videoScriptApprove.post";
import { videoScriptRewritePostRoute } from "@vf/videos/api/routes/src/videoScriptRewrite.post";
import { videosGetRoute } from "@vf/videos/api/routes/src/videos.get";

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
  videoScriptGetRoute,
  videoScriptPutRoute,
  videoScriptApprovePostRoute,
  videoScriptRewritePostRoute,
  videoRerenderPostRoute,
  videoChatGetRoute,
  videoChatPostRoute,
  videoChatApplyPostRoute,
  videoChatUndoPostRoute,
  videoGetRoute,
];
