// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared env keys, stage resolver, and types
import { EnvKey, requireStage, type Stage } from "@vf/shared";

// Runtime layer handler wrapper and CQRS DynamoDB client interfaces
import { createLayerHandler, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Domain input types
import type { CreateArtStyleRequest, UpdateArtStyleInput } from "@vf/styles/domain/artStyle/artStyle.schema";

// Infrastructure CQRS read/write repositories and the channels client
import { getArtStyle, listArtStyles } from "@vf/styles/infrastructure/artStyle/read.repository";
import { deleteArtStyle, putArtStyle, updateArtStyle } from "@vf/styles/infrastructure/artStyle/write.repository";
import { countChannelsByStyle } from "@vf/styles/infrastructure/channel/channel.ops";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;

const styleTable = process.env[EnvKey.StylesStyleTableName] ?? "";
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]styles-infrastructure
export const handler = createLayerHandler({
  "artStyleRead.get": (payload, ctx) => getArtStyle(readClient, styleTable, (payload as { id: string }).id, ctx),
  "artStyleRead.list": (_payload, ctx) => listArtStyles(readClient, styleTable, ctx),
  "artStyleRepo.put": (payload, ctx) => putArtStyle(writeClient, styleTable, payload as CreateArtStyleRequest, ctx),
  "artStyleRepo.update": (payload, ctx) =>
    updateArtStyle(writeClient, readClient, styleTable, payload as UpdateArtStyleInput, ctx),
  "artStyleRepo.delete": (payload, ctx) => deleteArtStyle(writeClient, styleTable, payload as { id: string }, ctx),
  "channelRead.countByArtStyle": (payload, ctx) =>
    countChannelsByStyle(undefined, stage, (payload as { id: string }).id, ctx),
});
