// External Pulumi AWS types
import type * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the function other services call: it can read channels, never write them
export function createChannelsInternal(stage: Stage, channelTable: aws.dynamodb.Table) {
  // channel.get and channel.countByArtStyle, invoked by ai, styles, pitches, videos and youtube
  const internalFn = new sst.aws.Function("ChannelsInternal", {
    handler: "internal/internal.handler.handler",
    timeout: "15 seconds",
    memory: "256 MB",
    environment: { CHANNELS_CHANNEL_TABLE_NAME: channelTable.name, STAGE: stage },
    permissions: [{ actions: ["dynamodb:GetItem", "dynamodb:Query"], resources: [channelTable.arn] }],
  });

  return { internalFn };
}
