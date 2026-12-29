// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual account HTTP routes
import { deleteDriveRoute } from "@vf/account/api/routes/src/drive.delete";
import { getDriveGetRoute } from "@vf/account/api/routes/src/drive.get";
import { authorizeDrivePostRoute } from "@vf/account/api/routes/src/driveAuthorize.post";
import { completeDrivePostRoute } from "@vf/account/api/routes/src/driveComplete.post";
import { healthGetRoute } from "@vf/account/api/routes/src/health.get";
import { deleteUserKeyRoute } from "@vf/account/api/routes/src/userKey.delete";
import { getUserKeyGetRoute } from "@vf/account/api/routes/src/userKey.get";
import { saveUserKeyPutRoute } from "@vf/account/api/routes/src/userKey.put";

// Ordered list of all HTTP routes for the account service
export const accountRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  getUserKeyGetRoute,
  saveUserKeyPutRoute,
  deleteUserKeyRoute,
  getDriveGetRoute,
  authorizeDrivePostRoute,
  completeDrivePostRoute,
  deleteDriveRoute,
];
