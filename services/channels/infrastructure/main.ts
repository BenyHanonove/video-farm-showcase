// External AWS DynamoDB SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain input types
import type { ValidatedCreateChannel } from "@vf/channels/domain/channel";

// Infrastructure DynamoDB repository operations
import { listChannels, putChannel } from "@vf/channels/infrastructure/channel-repo";

// Shared DynamoDB document client reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const tableName = process.env.CHANNEL_TABLE_NAME ?? "";

// Composition root for vf-[dev-]channels-infrastructure
export const handler = createLayerHandler({
  "channelRepo.put": (payload, ctx) =>
    putChannel(doc, tableName, payload as ValidatedCreateChannel, ctx),
  "channelRepo.list": (_payload, ctx) => listChannels(doc, tableName, ctx),
});
