// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared types
import type { ModelStep, ModelStepConfig, Stage } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain pitch types
import type { PitchBrief } from "@vf/pitches/domain/pitch";

// Infrastructure repository and AI operations
import {
  approvePitch,
  createPlaceholders,
  getPitchById,
  listPitches,
  listTopicKeys,
  markPitchFailed,
  rejectPitch,
  saveGeneratedPitch,
  savePitchRevision,
  setPitchRevising,
} from "@vf/pitches/infrastructure/pitch-repo";
import {
  aiGenerateConceptThumb,
  aiGeneratePitches,
  aiRevisePitch,
  publishPitchEvent,
  readChannelUpstream,
  resolveModelUpstream,
} from "@vf/pitches/infrastructure/ai-ops";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const ssm = new SSMClient({});
const events = new EventBridgeClient({});

const pitchTable = process.env.PITCH_TABLE_NAME ?? "";
const channelTable = process.env.CHANNEL_TABLE_NAME ?? "";
const modelTable = process.env.MODEL_TABLE_NAME ?? "";
const assetsBucket = process.env.ASSETS_BUCKET ?? "";
const busName = process.env.EVENT_BUS_NAME ?? "";
const stage: Stage = process.env.STAGE === "live" ? "live" : "dev";

// Composition root for vf-[dev-]pitches-infrastructure
export const handler = createLayerHandler({
  "channelRead.get": (payload, ctx) => readChannelUpstream(doc, channelTable, (payload as { id: string }).id, ctx),
  "modelRead.resolveStep": (payload) => {
    const p = payload as { channelId: string; step: ModelStep };
    return resolveModelUpstream(doc, ssm, modelTable, stage, p.channelId, p.step);
  },
  "pitchRepo.createPlaceholders": (payload, ctx) => {
    const p = payload as { channelId: string; count: number };
    return createPlaceholders(doc, pitchTable, p.channelId, p.count, ctx);
  },
  "pitchRepo.listTopics": (payload) =>
    listTopicKeys(doc, pitchTable, (payload as { channelId: string }).channelId),
  "pitchRepo.list": (payload, ctx) =>
    listPitches(doc, s3, pitchTable, assetsBucket, payload as { status: string; channelId?: string; limit?: number }, ctx),
  "pitchRepo.getById": (payload, ctx) =>
    getPitchById(doc, s3, pitchTable, assetsBucket, (payload as { id: string }).id, ctx),
  "pitchRepo.saveGenerated": (payload) =>
    saveGeneratedPitch(
      doc,
      pitchTable,
      payload as { channelId: string; id: string; title: string; brief: PitchBrief; topicKey: string; conceptThumbKey: string },
    ),
  "pitchRepo.markFailed": (payload) =>
    markPitchFailed(doc, pitchTable, payload as { channelId: string; id: string; step: string; message: string }),
  "pitchRepo.setRevising": (payload, ctx) =>
    setPitchRevising(doc, pitchTable, payload as { id: string; timestamp: number }, ctx),
  "pitchRepo.saveRevision": (payload) =>
    savePitchRevision(
      doc,
      pitchTable,
      payload as { channelId: string; id: string; revision: number; title: string; brief: PitchBrief; conceptThumbKey: string; comment: string },
    ),
  "pitchRepo.approve": (payload, ctx) =>
    approvePitch(doc, pitchTable, payload as { id: string; timestamp?: number }, ctx),
  "pitchRepo.reject": (payload, ctx) =>
    rejectPitch(doc, pitchTable, payload as { id: string; timestamp?: number; reason?: string }, ctx),
  "ai.generatePitches": (payload) =>
    aiGeneratePitches(payload as { bible: unknown; existingTopics: string[]; count: number; hint?: string; setting: ModelStepConfig }),
  "ai.revisePitch": (payload) =>
    aiRevisePitch(payload as { title: string; brief: PitchBrief; comment: string; setting: ModelStepConfig }),
  "ai.generateConceptThumb": (payload) =>
    aiGenerateConceptThumb(
      s3,
      assetsBucket,
      payload as { channelId: string; pitchId: string; revision: number; prompt: string; setting: ModelStepConfig },
    ),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: unknown };
    return publishPitchEvent(events, busName, p.detailType, p.detail);
  },
  "jobs.dispatch": (payload) => publishPitchEvent(events, busName, "pitches.job.requested", payload),
});
