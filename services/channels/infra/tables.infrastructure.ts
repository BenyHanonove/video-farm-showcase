// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Channel and ModelSetting DynamoDB tables and publish identifiers to SSM
export function createChannelsTables(stage: Stage, isLive: boolean) {
  const channelTableName = isLive ? "VF-Channel" : "VF-Dev-Channel";
  const modelTableName = isLive ? "VF-ModelSetting" : "VF-Dev-ModelSetting";

  // Main channel table with composite key (owner, id) and name# guard items
  const channelTable = new aws.dynamodb.Table("ChannelTable", {
    name: channelTableName,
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

  // Per-channel model override registry (PK channelId, SK step)
  const modelSettingTable = new aws.dynamodb.Table("ModelSettingTable", {
    name: modelTableName,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    rangeKey: "step",
    attributes: [
      { name: "channelId", type: "S" },
      { name: "step", type: "S" },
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
  new aws.ssm.Parameter("SsmModelTableName", {
    name: `/vf/${stage}/channels/tables/model-setting/name`,
    type: "String",
    value: modelSettingTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmModelTableArn", {
    name: `/vf/${stage}/channels/tables/model-setting/arn`,
    type: "String",
    value: modelSettingTable.arn,
    overwrite: true,
  });

  return { channelTable, modelSettingTable };
}
