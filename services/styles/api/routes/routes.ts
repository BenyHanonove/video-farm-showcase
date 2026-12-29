// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual styles HTTP routes
import { deleteArtStyleRoute } from "@vf/styles/api/routes/src/artStyle.delete";
import { updateArtStylePatchRoute } from "@vf/styles/api/routes/src/artStyle.patch";
import { createArtStylePostRoute } from "@vf/styles/api/routes/src/artStyle.post";
import { listArtStylesGetRoute } from "@vf/styles/api/routes/src/artStyles.get";
import { healthGetRoute } from "@vf/styles/api/routes/src/health.get";

// Ordered list of all HTTP routes for the styles service
export const stylesRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  createArtStylePostRoute,
  listArtStylesGetRoute,
  updateArtStylePatchRoute,
  deleteArtStyleRoute,
];
