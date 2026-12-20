// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Video DynamoDB table and publish identifiers to SSM
export function createProductionTables(stage: Stage, isLive: boolean) {
  const tableName = isLive ? "VF-Video" : "VF-Dev-Video";

  const videoTable = new aws.dynamodb.Table("VideoTable", {
    name: tableName,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    rangeKey: "id",
    attributes: [
      { name: "channelId", type: "S" },
      { name: "id", type: "S" },
    ],
    globalSecondaryIndexes: [{ name: "byId", hashKey: "id", projectionType: "ALL" }],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  new aws.ssm.Parameter("SsmVideoTableName", {
    name: `/vf/${stage}/production/tables/video/name`,
    type: "String",
    value: videoTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmVideoTableArn", {
    name: `/vf/${stage}/production/tables/video/arn`,
    type: "String",
    value: videoTable.arn,
    overwrite: true,
  });

  return { videoTable };
}
