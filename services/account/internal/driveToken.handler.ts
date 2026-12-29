// Shared env keys and stage resolver
import { EnvKey, requireStage } from "@vf/shared";

// Runtime layer handler wrapper and secret reader
import { createLayerHandler, createSsmSecureReader } from "@vf/runtime";

// The one operation of this function
import { getDriveAccessToken, type DriveTokenDeps } from "@vf/account/infrastructure/drive/driveToken.ops";

// One op only, because IAM can limit callers to a function but not to an op
export function createDriveTokenHandler(deps: DriveTokenDeps) {
  return createLayerHandler({
    "secret.driveAccessToken": (_payload, ctx) => getDriveAccessToken(deps, ctx),
  });
}

// Composition root for vf-[dev-]account-drivetoken
export const handler = createDriveTokenHandler({
  read: createSsmSecureReader(),
  stage: requireStage(process.env[EnvKey.Stage]),
  fetch: globalThis.fetch,
});
