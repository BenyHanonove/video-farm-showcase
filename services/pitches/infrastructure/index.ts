// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys, stage resolver, and types
import { EnvKey, requireStage, type ChatMessageDto, type ChatMessageRecord, type JsonValue, type ModelStep, type ModelStepConfig, type PromptKey, type ProviderName, type RequestContext, type Stage } from "@vf/shared";

// Runtime layer handler wrapper, secrets helper, and CQRS DynamoDB client interfaces
import {
  createCachedReader,
  createLayerHandler,
  createSsmSecureReader,
  resolvePrompt,
  resolveProviderKey,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime";

// Domain pitch types
import type { PitchBrief, PitchTexts } from "@vf/pitches/domain/pitch.domain";
import type { CreatePitchRequest, UpdatePitchRequest } from "@vf/pitches/domain/pitches.contract";

// Infrastructure CQRS read/write repositories and AI operations
import {
  getPitchById,
  listPitches,
  listTopicKeys,
} from "@vf/pitches/infrastructure/pitch/read.repository";
import {
  approvePitch,
  createOwnerPitch,
  createPlaceholders,
  deletePitch,
  markPitchFailed,
  rejectPitch,
  revertRevising,
  saveGeneratedPitch,
  savePitchRevision,
  savePitchThumbnail,
  setPitchRevising,
  updatePitch,
} from "@vf/pitches/infrastructure/pitch/write.repository";
import { getChatMessage, getPitchChat } from "@vf/pitches/infrastructure/pitchChat/read.repository";
import {
  addChatMessage,
  claimChatTurn,
  endChatTurn,
  markChatMessage,
  saveChatReply,
  startChatTurn,
  type TurnKey,
} from "@vf/pitches/infrastructure/pitchChat/write.repository";
import {
  aiChatPitch,
  aiGenerateConceptThumb,
  aiGeneratePitches,
  aiRevisePitch,
  publishPitchEvent,
  readChannelUpstream,
  resolveModelUpstream,
} from "@vf/pitches/infrastructure/ai/ai.ops";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const s3 = new S3Client({});
const ssm = new SSMClient({});
const events = new EventBridgeClient({});

const pitchTable = process.env[EnvKey.PitchTableName] ?? "";
const pitchChatTable = process.env[EnvKey.PitchChatTableName] ?? "";
const channelTable = process.env[EnvKey.ChannelTableName] ?? "";
const artStyleTable = process.env[EnvKey.ArtStyleTableName] ?? "";
const promptTable = process.env[EnvKey.PromptTableName] ?? "";
const modelTable = process.env[EnvKey.ModelTableName] ?? "";
const userTables = {
  settings: process.env[EnvKey.UserSettingsTableName] ?? "",
  catalog: process.env[EnvKey.ModelCatalogTableName] ?? "",
};
const assetsBucket = process.env[EnvKey.AssetsBucket] ?? "";
const busName = process.env[EnvKey.EventBusName] ?? "";
const stage: Stage = requireStage(process.env[EnvKey.Stage]);
const cachedSecretReader = createCachedReader(createSsmSecureReader(ssm));
// Key resolver for the calling user (own key, else the stage key)
const keyResolverFor = (ctx: RequestContext) => (provider: ProviderName) =>
  resolveProviderKey(provider, stage, cachedSecretReader, ctx.ownerId);
// The calling user's own instructions for a prompt
const instructionsFor = (ctx: RequestContext, key: PromptKey) =>
  resolvePrompt({ client: readClient, table: promptTable }, ctx.ownerId, key);

// Composition root for vf-[dev-]pitches-infrastructure
export const handler = createLayerHandler({
  "channelRead.get": (payload, ctx) => readChannelUpstream(doc, channelTable, artStyleTable, (payload as { id: string }).id, ctx),
  "modelRead.resolveStep": (payload, ctx) => {
    const p = payload as { channelId: string; step: ModelStep };
    return resolveModelUpstream(doc, ssm, modelTable, stage, p.channelId, p.step, ctx.ownerId, userTables);
  },
  "pitchRepo.createPlaceholders": (payload, ctx) => {
    const p = payload as { channelId: string; count: number };
    return createPlaceholders(writeClient, pitchTable, p.channelId, p.count, ctx);
  },
  "pitchRepo.listTopics": (payload) =>
    listTopicKeys(readClient, pitchTable, (payload as { channelId: string }).channelId),
  "pitchRepo.list": (payload, ctx) =>
    listPitches(
      readClient,
      s3,
      pitchTable,
      assetsBucket,
      payload as { status: string; channelId?: string; limit?: number; cursor?: string },
      ctx,
    ),
  "pitchRepo.getById": (payload, ctx) =>
    getPitchById(readClient, s3, pitchTable, assetsBucket, (payload as { id: string }).id, ctx),
  "pitchRepo.saveGenerated": (payload) =>
    saveGeneratedPitch(
      writeClient,
      pitchTable,
      payload as { channelId: string; id: string; title: string; brief: PitchBrief; topicKey: string; conceptThumbKey: string } & PitchTexts,
      readClient,
    ),
  "pitchRepo.markFailed": (payload) =>
    markPitchFailed(writeClient, pitchTable, payload as { channelId: string; id: string; step: string; message: string }),
  "pitchRepo.setRevising": (payload, ctx) =>
    setPitchRevising(writeClient, readClient, pitchTable, payload as { id: string; timestamp: number }, ctx),
  "pitchRepo.revertRevising": (payload, ctx) =>
    revertRevising(writeClient, readClient, pitchTable, payload as { id: string; channelId?: string; timestamp: number }, ctx),
  "pitchRepo.saveRevision": (payload) =>
    savePitchRevision(
      writeClient,
      readClient,
      pitchTable,
      payload as { channelId: string; id: string; revision: number; title: string; brief: PitchBrief; conceptThumbKey: string; comment: string; timestamp: number } & PitchTexts,
    ),
  "pitchRepo.saveThumbnail": (payload) =>
    savePitchThumbnail(writeClient, readClient, pitchTable, payload as { channelId: string; id: string; conceptThumbKey: string; timestamp: number }),
  "pitchRepo.create": (payload, ctx) =>
    createOwnerPitch(writeClient, pitchTable, payload as CreatePitchRequest & { channelId: string }, ctx),
  "pitchRepo.update": (payload, ctx) =>
    updatePitch(writeClient, readClient, pitchTable, payload as UpdatePitchRequest & { id: string }, ctx),
  "pitchRepo.delete": (payload, ctx) =>
    deletePitch(writeClient, readClient, pitchTable, payload as { id: string; timestamp: number }, ctx),
  "pitchRepo.approve": (payload, ctx) =>
    approvePitch(writeClient, readClient, pitchTable, payload as { id: string; timestamp?: number }, ctx),
  "pitchRepo.reject": (payload, ctx) =>
    rejectPitch(writeClient, readClient, pitchTable, payload as { id: string; timestamp?: number; reason?: string }, ctx),
  "pitchChat.get": (payload, ctx) =>
    getPitchChat(readClient, pitchTable, pitchChatTable, (payload as { id: string }).id, ctx),
  "pitchChat.getMessage": (payload) =>
    getChatMessage(readClient, pitchChatTable, payload as { id: string; messageId: string }),
  "pitchChat.start": (payload) => startChatTurn(writeClient, pitchTable, payload as TurnKey),
  "pitchChat.claim": (payload) => claimChatTurn(writeClient, pitchTable, payload as TurnKey),
  "pitchChat.end": (payload) => endChatTurn(writeClient, pitchTable, payload as TurnKey),
  "pitchChat.add": (payload) =>
    addChatMessage(writeClient, pitchChatTable, payload as { pitchId: string; id: string; role: "owner"; text: string }),
  "pitchChat.reply": (payload) =>
    saveChatReply(writeClient, pitchTable, pitchChatTable, payload as TurnKey & Pick<ChatMessageRecord, "text" | "proposal" | "before" | "failed">),
  "pitchChat.mark": (payload) =>
    markChatMessage(writeClient, pitchChatTable, payload as { id: string; messageId: string; mark: "appliedAt" | "revertedAt" }),
  "ai.chatPitch": async (payload, ctx) =>
    aiChatPitch(
      {
        ...(payload as { state: string; background?: string; fields: Array<{ name: string; description: string }>; messages: ChatMessageDto[]; setting: ModelStepConfig }),
        instructions: await instructionsFor(ctx, "chat"),
      },
      keyResolverFor(ctx),
    ),
  "ai.generatePitches": async (payload, ctx) =>
    aiGeneratePitches(
      {
        ...(payload as { bible: JsonValue | object; existingTopics: string[]; count: number; hint?: string; setting: ModelStepConfig }),
        instructions: await instructionsFor(ctx, "pitch"),
      },
      keyResolverFor(ctx),
    ),
  "ai.revisePitch": async (payload, ctx) =>
    aiRevisePitch(
      {
        ...(payload as { title: string; brief: PitchBrief; comment: string; bible?: JsonValue | object; summary?: string; productionPrompt?: string; setting: ModelStepConfig }),
        instructions: await instructionsFor(ctx, "pitchRevision"),
      },
      keyResolverFor(ctx),
    ),
  "ai.generateConceptThumb": (payload, ctx) =>
    aiGenerateConceptThumb(
      s3,
      assetsBucket,
      payload as { channelId: string; pitchId: string; revision?: number; basePrompt?: string; hook: string; words?: string; note?: string; setting: ModelStepConfig },
      keyResolverFor(ctx),
    ),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: JsonValue | object };
    return publishPitchEvent(events, busName, p.detailType, p.detail);
  },
  "jobs.dispatch": (payload) => publishPitchEvent(events, busName, "pitches.job.requested", payload),
});
