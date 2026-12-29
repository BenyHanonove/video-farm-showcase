// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type, SSM ARN builder, and the stage key's parameter name
import { buildSsmParameterArn, type Stage } from "@vf/shared";
import { openRouterKeyParam } from "@vf/runtime";

// Provision one function per secret for other services, each reading only its own parameters
export function createAccountInternal(stage: Stage, accountId: string) {
  const region = aws.getRegionOutput().region;
  const stageKeyArn = region.apply((r) => buildSsmParameterArn(r, accountId, openRouterKeyParam(stage)));
  const userKeysArn = region.apply((r) => buildSsmParameterArn(r, accountId, `/vf-secrets/${stage}/users/*/openrouter-key`));
  const userDriveArn = region.apply((r) => buildSsmParameterArn(r, accountId, `/vf-secrets/${stage}/users/*/google-drive`));

  // secret.openRouterKey, invoked by channels, pitches and videos
  const openRouterKeyFn = new sst.aws.Function("AccountOpenRouterKey", {
    handler: "internal/openRouterKey.handler.handler",
    timeout: "15 seconds",
    memory: "256 MB",
    environment: { STAGE: stage },
    permissions: [{ actions: ["ssm:GetParameter"], resources: [stageKeyArn, userKeysArn] }],
  });

  // secret.driveAccessToken, invoked by videos; three tries at Google fit in the timeout
  const driveTokenFn = new sst.aws.Function("AccountDriveToken", {
    handler: "internal/driveToken.handler.handler",
    timeout: "60 seconds",
    memory: "256 MB",
    environment: { STAGE: stage },
    permissions: [{ actions: ["ssm:GetParameter"], resources: [userDriveArn] }],
  });

  return { openRouterKeyFn, driveTokenFn };
}
