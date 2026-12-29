// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the channels table; nothing is published, because no other service may use it
export function createChannelsTables(stage: Stage) {
  const isLive = stage === "live";

  // Channels per user (PK owner, SK id) and their name# guard items
  const channel = new aws.dynamodb.Table("ChannelsChannelTable", {
    name: isLive ? "VF-Channels-Channel" : "VF-Dev-Channels-Channel",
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

  return { channel };
}
