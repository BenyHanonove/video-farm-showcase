// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Channel DynamoDB table and publish name/ARN to SSM
export function createChannelsTables(stage: Stage, isLive: boolean) {
  const tableName = isLive ? "VF-Channel" : "VF-Dev-Channel";

  // Main channel table with composite key (owner, id) and name# guard items
  const channelTable = new aws.dynamodb.Table("ChannelTable", {
    name: tableName,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "owner",
    rangeKey: "id",
    attributes: [
      { name: "owner", type: "S" },
      { name: "id", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Publish table identifiers to SSM for downstream read-only consumers
  new aws.ssm.Parameter("SsmChannelTableName", {
    name: `/vf/${stage}/channels/tables/channel/name`,
    type: "String",
    value: channelTable.name,
    overwrite: true,
  });

  new aws.ssm.Parameter("SsmChannelTableArn", {
    name: `/vf/${stage}/channels/tables/channel/arn`,
    type: "String",
    value: channelTable.arn,
    overwrite: true,
  });

  return { channelTable };
}
