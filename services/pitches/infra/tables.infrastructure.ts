// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Pitch DynamoDB table with byStatus GSI and publish identifiers to SSM
export function createPitchesTables(stage: Stage, isLive: boolean) {
  const tableName = isLive ? "VF-Pitch" : "VF-Dev-Pitch";

  const pitchTable = new aws.dynamodb.Table("PitchTable", {
    name: tableName,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    rangeKey: "id",
    attributes: [
      { name: "channelId", type: "S" },
      { name: "id", type: "S" },
      { name: "owner", type: "S" },
      { name: "statusCreatedAt", type: "S" },
    ],
    globalSecondaryIndexes: [
      {
        name: "byStatus",
        hashKey: "owner",
        rangeKey: "statusCreatedAt",
        projectionType: "ALL",
      },
      {
        name: "byId",
        hashKey: "id",
        projectionType: "ALL",
      },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Chat messages per pitch (PK pitchId, SK id)
  const pitchChatTable = new aws.dynamodb.Table("PitchChatTable", {
    name: isLive ? "VF-PitchChat" : "VF-Dev-PitchChat",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "pitchId",
    rangeKey: "id",
    attributes: [
      { name: "pitchId", type: "S" },
      { name: "id", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Publish identifiers to SSM for downstream production read-only access
  new aws.ssm.Parameter("SsmPitchTableName", {
    name: `/vf/${stage}/pitches/tables/pitch/name`,
    type: "String",
    value: pitchTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmPitchTableArn", {
    name: `/vf/${stage}/pitches/tables/pitch/arn`,
    type: "String",
    value: pitchTable.arn,
    overwrite: true,
  });

  return { pitchTable, pitchChatTable };
}
