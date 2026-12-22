// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual pitches HTTP routes
import { healthGetRoute } from "@vf/pitches/api/routes/src/health.get";
import { pitchGetRoute } from "@vf/pitches/api/routes/src/pitch.get";
import { pitchApprovePostRoute } from "@vf/pitches/api/routes/src/pitchApprove.post";
import { pitchCommentPostRoute } from "@vf/pitches/api/routes/src/pitchComment.post";
import { pitchesGetRoute } from "@vf/pitches/api/routes/src/pitches.get";
import { pitchesBatchPostRoute } from "@vf/pitches/api/routes/src/pitchesBatch.post";
import { pitchesGeneratePostRoute } from "@vf/pitches/api/routes/src/pitchesGenerate.post";
import { pitchRejectPostRoute } from "@vf/pitches/api/routes/src/pitchReject.post";

// Ordered list of all HTTP routes for the pitches service
export const pitchesRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  pitchesGeneratePostRoute,
  pitchesGetRoute,
  pitchesBatchPostRoute,
  pitchCommentPostRoute,
  pitchApprovePostRoute,
  pitchRejectPostRoute,
  pitchGetRoute,
];
