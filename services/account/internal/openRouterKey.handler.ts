// Shared env keys and stage resolver
import { EnvKey, requireStage, type Stage } from "@vf/shared";

// Runtime layer handler wrapper and secret readers
import { createCachedReader, createLayerHandler, createSsmSecureReader, type SecureReader } from "@vf/runtime";

// The one operation of this function
import { getOpenRouterKey } from "@vf/account/infrastructure/key/openRouterKey.ops";

// One op only, because IAM can limit callers to a function but not to an op
export function createOpenRouterKeyHandler(read: SecureReader, stage: Stage) {
  return createLayerHandler({
    "secret.openRouterKey": (_payload, ctx) => getOpenRouterKey(read, stage, ctx),
  });
}

// Composition root for vf-[dev-]account-openrouterkey
export const handler = createOpenRouterKeyHandler(
  createCachedReader(createSsmSecureReader()),
  requireStage(process.env[EnvKey.Stage]),
);
