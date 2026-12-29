// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared env keys, stage resolver, and types
import { EnvKey, requireStage, type JsonValue, type LastEditor, type ModelStepConfig, type RequestContext, type Stage } from "@vf/shared";

// Runtime layer handler wrapper and CQRS DynamoDB client interfaces
import { createLayerHandler, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Domain types
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto, ChannelStatusAction, UpdateChannelInput, ValidatedCreateChannel } from "@vf/channels/domain/channel/channel.types";

// Infrastructure CQRS read/write repositories, AI operations and calls to other services
import {
  getChannel,
  listChannels,
} from "@vf/channels/infrastructure/channel/read.repository";
import {
  approveBible,
  markBibleFailed,
  putChannel,
  saveBible,
  setBibleGenerating,
  setChannelStatus,
  updateChannel,
} from "@vf/channels/infrastructure/channel/write.repository";
import {
  aiGenerateBible,
  aiReviseBible,
  publishChannelEvent,
} from "@vf/channels/infrastructure/ai/ai.ops";
import { fetchOpenRouterKey, resolveBibleStep } from "@vf/channels/infrastructure/ai/upstream.ops";
import { getOwnedStyle } from "@vf/channels/infrastructure/style/style.ops";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const events = new EventBridgeClient({});

const channelTable = process.env[EnvKey.ChannelsChannelTableName] ?? "";
const busName = process.env[EnvKey.EventBusName] ?? "";
const stage: Stage = requireStage(process.env[EnvKey.Stage]);
// Key of the calling user, fetched only when a paid model runs
const keyResolverFor = (ctx: RequestContext) => () => fetchOpenRouterKey(undefined, stage, ctx);

// Composition root for vf-[dev-]channels-infrastructure
export const handler = createLayerHandler({
  "channelRepo.put": (payload, ctx) => putChannel(writeClient, channelTable, payload as ValidatedCreateChannel, ctx),
  "channelRepo.get": (payload, ctx) => getChannel(readClient, channelTable, (payload as { id: string }).id, ctx),
  "channelRepo.list": (payload, ctx) =>
    listChannels(readClient, channelTable, ctx, (payload ?? {}) as { archived?: boolean }),
  "channelRepo.update": (payload, ctx) =>
    updateChannel(writeClient, readClient, channelTable, payload as UpdateChannelInput, ctx),
  "channelRepo.setStatus": (payload, ctx) =>
    setChannelStatus(
      writeClient,
      readClient,
      channelTable,
      payload as { id: string; action: ChannelStatusAction; timestamp: number },
      ctx,
    ),
  "channelRepo.setBibleGenerating": (payload, ctx) =>
    setBibleGenerating(writeClient, channelTable, payload as { id: string; timestamp?: number }, ctx),
  "channelRepo.saveBible": (payload, ctx) =>
    saveBible(
      writeClient,
      readClient,
      channelTable,
      payload as {
        id: string;
        bible: ChannelBible;
        comment?: string;
        timestamp?: number;
        lastEditor: LastEditor;
        mode?: "job" | "edit";
      },
      ctx,
    ),
  "channelRepo.approveBible": (payload, ctx) =>
    approveBible(writeClient, channelTable, payload as { id: string; timestamp: number }, ctx),
  "channelRepo.markBibleFailed": (payload, ctx) =>
    markBibleFailed(writeClient, channelTable, payload as { id: string; message: string }, ctx),
  "styleRead.get": (payload, ctx) => getOwnedStyle(undefined, stage, (payload as { id: string }).id, ctx),
  "aiRead.resolveStep": (payload, ctx) =>
    resolveBibleStep(undefined, stage, payload as { channelId: string; promptKey: "bible" | "bibleRevision" }, ctx),
  "ai.generateBible": (payload, ctx) =>
    aiGenerateBible(
      payload as { channel: ChannelDto; hint?: string; setting: ModelStepConfig; instructions?: string },
      keyResolverFor(ctx),
    ),
  "ai.reviseBible": (payload, ctx) =>
    aiReviseBible(
      payload as { currentBible: ChannelBible; comment: string; setting: ModelStepConfig; instructions?: string },
      keyResolverFor(ctx),
    ),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: JsonValue | object };
    return publishChannelEvent(events, busName, p.detailType, p.detail);
  },
  "jobs.dispatch": (payload) => publishChannelEvent(events, busName, "channels.job.requested", payload),
});
