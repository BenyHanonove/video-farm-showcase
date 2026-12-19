// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared types
import type { LastEditor, ModelStep, ModelStepConfig, Stage } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain types
import type { ChannelBible, ChannelDto, ValidatedCreateChannel } from "@vf/channels/domain/channel";

// Infrastructure repository and AI operations
import {
  approveBible,
  getChannel,
  listChannels,
  putChannel,
  saveBible,
  setBibleGenerating,
} from "@vf/channels/infrastructure/channel-repo";
import {
  listEffectiveModels,
  putModelSetting,
  resolveModelStep,
} from "@vf/channels/infrastructure/model-repo";
import {
  aiGenerateBible,
  aiIsModelValid,
  aiListModels,
  aiReviseBible,
  publishChannelEvent,
} from "@vf/channels/infrastructure/ai-ops";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});
const events = new EventBridgeClient({});

const channelTable = process.env.CHANNEL_TABLE_NAME ?? "";
const modelTable = process.env.MODEL_TABLE_NAME ?? "";
const busName = process.env.EVENT_BUS_NAME ?? "";
const stage: Stage = process.env.STAGE === "live" ? "live" : "dev";

// Composition root for vf-[dev-]channels-infrastructure
export const handler = createLayerHandler({
  "channelRepo.put": (payload, ctx) => putChannel(doc, channelTable, payload as ValidatedCreateChannel, ctx),
  "channelRepo.get": (payload, ctx) => getChannel(doc, channelTable, (payload as { id: string }).id, ctx),
  "channelRepo.list": (_payload, ctx) => listChannels(doc, channelTable, ctx),
  "channelRepo.setBibleGenerating": (payload, ctx) =>
    setBibleGenerating(doc, channelTable, payload as { id: string; timestamp?: number }, ctx),
  "channelRepo.saveBible": (payload, ctx) =>
    saveBible(
      doc,
      channelTable,
      payload as { id: string; bible: ChannelBible; comment?: string; timestamp?: number; lastEditor: LastEditor },
      ctx,
    ),
  "channelRepo.approveBible": (payload, ctx) =>
    approveBible(doc, channelTable, payload as { id: string; timestamp: number }, ctx),
  "modelRepo.put": (payload) =>
    putModelSetting(doc, modelTable, payload as { channelId: string; step: ModelStep } & ModelStepConfig),
  "modelRepo.resolveStep": (payload) => {
    const p = payload as { channelId: string; step: ModelStep };
    return resolveModelStep(doc, ssm, modelTable, stage, p.channelId, p.step);
  },
  "modelRepo.listEffective": (payload) =>
    listEffectiveModels(doc, ssm, modelTable, stage, (payload as { channelId: string }).channelId),
  "modelRepo.isModelValid": (payload) =>
    aiIsModelValid(payload as { provider: "mock" | "openrouter"; model: string }),
  "ai.generateBible": (payload) =>
    aiGenerateBible(payload as { channel: ChannelDto; hint?: string; setting: ModelStepConfig }),
  "ai.reviseBible": (payload) =>
    aiReviseBible(payload as { currentBible: ChannelBible; comment: string; setting: ModelStepConfig }),
  "ai.listModels": (payload) => aiListModels((payload ?? {}) as { output?: string }),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: unknown };
    return publishChannelEvent(events, busName, p.detailType, p.detail);
  },
  "jobs.dispatch": (payload) => publishChannelEvent(events, busName, "channels.job.requested", payload),
});
