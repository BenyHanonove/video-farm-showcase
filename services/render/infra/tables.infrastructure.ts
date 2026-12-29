// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Render-Job DynamoDB table and publish its name to SSM
export function createRenderTables(stage: Stage, isLive: boolean) {
  const renderJobTable = new aws.dynamodb.Table("RenderJobTable", {
    name: isLive ? "VF-Render-Job" : "VF-Dev-Render-Job",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "id",
    attributes: [{ name: "id", type: "S" }],
    ttl: { attributeName: "expiresAt", enabled: true },
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  new aws.ssm.Parameter("SsmRenderJobTableName", {
    name: `/vf/${stage}/render/tables/job/name`,
    type: "String",
    value: renderJobTable.name,
    overwrite: true,
  });

  return { renderJobTable };
}
