// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual pitches HTTP routes
import { healthGetRoute } from "@vf/pitches/api/routes/src/health.get";
import { pitchGetRoute } from "@vf/pitches/api/routes/src/pitch.get";
import { pitchDeleteRoute } from "@vf/pitches/api/routes/src/pitch.delete";
import { pitchPatchRoute } from "@vf/pitches/api/routes/src/pitch.patch";
import { pitchApprovePostRoute } from "@vf/pitches/api/routes/src/pitchApprove.post";
import { pitchChatGetRoute } from "@vf/pitches/api/routes/src/pitchChat.get";
import { pitchChatPostRoute } from "@vf/pitches/api/routes/src/pitchChat.post";
import { pitchChatApplyPostRoute } from "@vf/pitches/api/routes/src/pitchChatApply.post";
import { pitchChatUndoPostRoute } from "@vf/pitches/api/routes/src/pitchChatUndo.post";
import { pitchCommentPostRoute } from "@vf/pitches/api/routes/src/pitchComment.post";
import { pitchesGetRoute } from "@vf/pitches/api/routes/src/pitches.get";
import { pitchesPostRoute } from "@vf/pitches/api/routes/src/pitches.post";
import { pitchThumbnailPostRoute } from "@vf/pitches/api/routes/src/pitchThumbnail.post";
import { pitchesBatchPostRoute } from "@vf/pitches/api/routes/src/pitchesBatch.post";
import { pitchesGeneratePostRoute } from "@vf/pitches/api/routes/src/pitchesGenerate.post";
import { pitchRejectPostRoute } from "@vf/pitches/api/routes/src/pitchReject.post";

// Ordered list of all HTTP routes for the pitches service
export const pitchesRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  pitchesGeneratePostRoute,
  pitchesPostRoute,
  pitchesGetRoute,
  pitchesBatchPostRoute,
  pitchChatGetRoute,
  pitchChatPostRoute,
  pitchChatApplyPostRoute,
  pitchChatUndoPostRoute,
  pitchCommentPostRoute,
  pitchThumbnailPostRoute,
  pitchApprovePostRoute,
  pitchRejectPostRoute,
  pitchGetRoute,
  pitchPatchRoute,
  pitchDeleteRoute,
];
