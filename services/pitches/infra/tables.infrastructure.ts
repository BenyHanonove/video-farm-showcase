// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// The two tables of the service
export interface PitchesTableResources {
  pitch: aws.dynamodb.Table;
  chat: aws.dynamodb.Table;
}

// Provision the pitches tables; nothing is published, because no other service may use them
export function createPitchesTables(stage: Stage): PitchesTableResources {
  const isLive = stage === "live";

  // Pitches per channel (PK channelId, SK id), by owner and status, and by id
  const pitch = new aws.dynamodb.Table("PitchesPitchTable", {
    name: isLive ? "VF-Pitches-Pitch" : "VF-Dev-Pitches-Pitch",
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
  const chat = new aws.dynamodb.Table("PitchesChatTable", {
    name: isLive ? "VF-Pitches-Chat" : "VF-Dev-Pitches-Chat",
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

  return { pitch, chat };
}
