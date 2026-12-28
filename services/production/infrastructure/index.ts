// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { S3Client } from "@aws-sdk/client-s3";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { SFNClient } from "@aws-sdk/client-sfn";
import { SQSClient } from "@aws-sdk/client-sqs";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys, stage resolver, and JSON types
import { EnvKey, requireStage, type JsonObject, type JsonValue, type RequestContext, type Visuals } from "@vf/shared";

// Runtime layer handler wrapper
import { createCachedReader, createLayerHandler, createSsmSecureReader, resolveProviderKey } from "@vf/runtime";

// Domain video types and script contract
import type { SaveScriptRequest } from "@vf/production/domain/production.contract";
import type { RawScene, VideoStatus } from "@vf/production/domain/video.domain";

// Infrastructure CQRS repositories and build step operations
import {
  getVideoById,
  listCostEntries,
  listVideos,
} from "@vf/production/infrastructure/video/read.repository";
import {
  addReviewComment,
  approveScriptRevision,
  approveVideo,
  claimThumbnail,
  finishThumbnail,
  createQueuedVideo,
  markQueuedFailed,
  markVideoFailed,
  markVideoPublished,
  rejectVideo,
  setExecutionArn,
  setPackageVideo,
  restoreThumbnail,
  setPreparingForRetry,
  startThumbnail,
  updateVideoPackage,
  updateVideoStatus,
} from "@vf/production/infrastructure/video/write.repository";
import {
  assertWithinCap,
  buildCheckArtifacts,
  verifyPitchApproved,
  buildEnqueueRender,
  buildFinalize,
  buildLoadContext,
  buildListScenes,
  buildLoadManifestInputs,
  buildResearch,
  buildSaveManifest,
  buildSaveScenes,
  buildSceneAssets,
  buildVerifyRender,
  publishProductionEvent,
  readScriptApproval,
  startWorkflow,
  type BuildDeps,
} from "@vf/production/infrastructure/build/build.ops";
import { answerVideoChat, buildChatThumbnail } from "@vf/production/infrastructure/build/chat.ops";
import { buildPlanScenesDraft } from "@vf/production/infrastructure/build/scenes.ops";
import { buildScript } from "@vf/production/infrastructure/build/script.ops";
import { getScript, saveScript } from "@vf/production/infrastructure/build/scriptEdit.ops";
import { getChatMessage, getVideoChat } from "@vf/production/infrastructure/videoChat/read.repository";
import {
  addChatMessage,
  claimChatTurn,
  endChatTurn,
  expireThumbnail,
  markChatMessage,
  saveChatReply,
  startChatTurn,
  type TurnKey,
} from "@vf/production/infrastructure/videoChat/write.repository";
import { getFleetStatus } from "@vf/production/infrastructure/fleet/fleet.ops";
import { archiveVideo, createDriveSecretReader, type DriveDeps } from "@vf/production/infrastructure/drive/drive.ops";

const sqs = new SQSClient({});
const renderJobTable = process.env[EnvKey.RenderJobTableName] ?? "";
const renderQueueUrl = process.env[EnvKey.RenderQueueUrl] ?? "";

const videoChatTable = process.env[EnvKey.VideoChatTableName] ?? "";

const ssm = new SSMClient({});
const stage = requireStage(process.env[EnvKey.Stage]);
const readSecret = createCachedReader(createSsmSecureReader(ssm));

// Shared AWS clients reused across warm invocations
const deps: Omit<BuildDeps, "ownerId" | "resolveKey"> = {
  doc: DynamoDBDocumentClient.from(new DynamoDBClient({})),
  s3: new S3Client({}),
  ssm,
  sfn: new SFNClient({}),
  events: new EventBridgeClient({}),
  stage,
  userTables: {
    settings: process.env[EnvKey.UserSettingsTableName] ?? "",
    catalog: process.env[EnvKey.ModelCatalogTableName] ?? "",
  },
  videoTable: process.env[EnvKey.VideoTableName] ?? "",
  channelTable: process.env[EnvKey.ChannelTableName] ?? "",
  modelTable: process.env[EnvKey.ModelTableName] ?? "",
  artStyleTable: process.env[EnvKey.ArtStyleTableName] ?? "",
  promptTable: process.env[EnvKey.PromptTableName] ?? "",
  pitchTable: process.env[EnvKey.PitchTableName] ?? "",
  assetsBucket: process.env[EnvKey.AssetsBucket] ?? "",
  busName: process.env[EnvKey.EventBusName] ?? "",
  stateMachineArn: process.env[EnvKey.BuildStateMachineArn] ?? "",
  renderJobTable,
};

const driveDeps: DriveDeps = {
  doc: deps.doc,
  s3: deps.s3,
  videoTable: deps.videoTable,
  channelTable: deps.channelTable,
  assetsBucket: deps.assetsBucket,
  fetch: globalThis.fetch,
  readSecret: createDriveSecretReader(new SecretsManagerClient({}), stage),
};

// Build deps of one request, bound to the user in its context
const depsFor = ({ ownerId }: RequestContext): BuildDeps => ({
  ...deps,
  ownerId,
  resolveKey: (provider) => resolveProviderKey(provider, stage, readSecret, ownerId),
});

// Composition root for vf-[dev-]production-infrastructure
export const handler = createLayerHandler({
  "videoRepo.createQueued": (payload, ctx) =>
    createQueuedVideo(deps.doc, deps.doc, deps.videoTable, payload as { channelId: string; pitchId: string; visuals?: Visuals }, ctx),
  "videoRepo.setExecutionArn": (payload) =>
    setExecutionArn(deps.doc, deps.videoTable, payload as { channelId: string; id: string; executionArn: string; attempt?: number }),
  "videoRepo.updateStatus": (payload) =>
    updateVideoStatus(deps.doc, deps.videoTable, payload as { channelId: string; id: string; status: VideoStatus; from?: VideoStatus[]; expectedAttempt?: number }),
  "videoRepo.setPreparingForRetry": (payload) =>
    setPreparingForRetry(
      deps.doc,
      deps.videoTable,
      deps.stateMachineArn,
      payload as { channelId: string; id: string; attempt: number; expectedAttempt: number; expectedTimestamp?: number; approvedRevision?: number; rerender?: boolean; beforeAssets?: boolean },
    ),
  "videoRepo.markQueuedFailed": (payload) =>
    markQueuedFailed(deps.doc, deps.videoTable, payload as { channelId: string; id: string; reason: string }),
  "videoRepo.markFailed": (payload) =>
    markVideoFailed(deps.doc, deps.videoTable, payload as { channelId: string; id: string; step: string; message: string; attempt?: number }),
  "videoRepo.list": (payload, ctx) =>
    listVideos(
      deps.doc,
      deps.videoTable,
      (payload ?? {}) as { channelId?: string; status?: string; limit?: number; cursor?: string },
      ctx,
    ),
  "videoRepo.getById": (payload, ctx) =>
    getVideoById(deps.doc, deps.s3, deps.videoTable, deps.assetsBucket, (payload as { id: string }).id, ctx),
  "videoRepo.listCostEntries": (payload, ctx) =>
    listCostEntries(deps.doc, deps.videoTable, (payload ?? {}) as { channelId?: string; from?: number; to?: number }, ctx),
  "workflow.start": (payload, ctx) => {
    const p = payload as { channelId: string; videoId: string; attempt?: number; visuals?: Visuals } & JsonObject;
    return startWorkflow(depsFor(ctx), p, p.attempt ?? 1);
  },
  "build.loadContext": (payload, ctx) => buildLoadContext(depsFor(ctx), payload as { channelId: string }, ctx),
  "build.research": (payload, ctx) =>
    buildResearch(depsFor(ctx), payload as { channelId: string; videoId: string; pitchId: string }, ctx),
  "build.script": (payload, ctx) => buildScript(depsFor(ctx), payload as { channelId: string; videoId: string; attempt?: number }, ctx),
  "build.planScenesDraft": (payload, ctx) =>
    buildPlanScenesDraft(depsFor(ctx), payload as { channelId: string; videoId: string; visuals?: Visuals; attempt?: number }, ctx),
  "build.saveScenes": (payload, ctx) =>
    buildSaveScenes(depsFor(ctx), payload as { channelId: string; videoId: string; scenes: RawScene[] }),
  "script.get": (payload, ctx) => getScript(depsFor(ctx), payload as { id: string }, ctx),
  "script.save": (payload, ctx) => saveScript(depsFor(ctx), payload as SaveScriptRequest & { id: string; chat?: "apply" | "undo" }, ctx),
  "build.scriptApproval": (payload) => readScriptApproval(deps, payload as { channelId: string; videoId: string }),
  "videoRepo.approveScriptRevision": (payload) =>
    approveScriptRevision(deps.doc, deps.videoTable, payload as { channelId: string; id: string; revision: number; expectedAttempt?: number }),
  "build.listScenes": (payload) => buildListScenes(deps, payload as { channelId: string; videoId: string }),
  "build.sceneAssets": (payload, ctx) =>
    buildSceneAssets(depsFor(ctx), payload as { channelId: string; videoId: string; no: number }, ctx),
  "build.finalize": (payload, ctx) => buildFinalize(depsFor(ctx), payload as { channelId: string; videoId: string; revise?: boolean }, ctx),
  "build.loadManifestInputs": (payload, ctx) => buildLoadManifestInputs(depsFor(ctx), payload as { channelId: string; videoId: string }),
  "build.saveManifest": (payload, ctx) =>
    buildSaveManifest(depsFor(ctx), payload as { channelId: string; videoId: string; manifest: { totalDurationSec: number } }),
  "build.enqueueRender": (payload) =>
    buildEnqueueRender(deps, payload as { channelId: string; videoId: string; attempt?: number }),
  "pitchRead.verifyApproved": (payload) =>
    verifyPitchApproved(deps, payload as { channelId: string; pitchId: string }),
  "build.checkArtifacts": (payload) =>
    buildCheckArtifacts(deps, payload as { channelId: string; videoId: string; step: string }),
  "build.checkCap": (payload, ctx) => {
    const { channelId, videoId } = payload as { channelId: string; videoId: string };
    return assertWithinCap(depsFor(ctx), channelId, videoId);
  },
  "build.verifyRender": (payload) => buildVerifyRender(deps, payload as { channelId: string; videoId: string }),
  "videoRepo.setPackageVideo": (payload) =>
    setPackageVideo(deps.doc, deps.videoTable, payload as { channelId: string; id: string; videoKey: string }),
  "jobs.dispatch": (payload) => publishProductionEvent(deps.events, deps.busName, "production.job.requested", payload as JsonObject),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: JsonValue };
    return publishProductionEvent(deps.events, deps.busName, p.detailType, p.detail);
  },
  "fleet.status": () => getFleetStatus(deps.doc, sqs, renderJobTable, renderQueueUrl),
  "videoRepo.approve": (payload, ctx) =>
    approveVideo(deps.doc, deps.doc, deps.videoTable, payload as { id: string; timestamp: number }, ctx),
  "videoRepo.addComment": (payload, ctx) =>
    addReviewComment(deps.doc, deps.doc, deps.videoTable, payload as { id: string; text: string; scope: string; timestamp: number }, ctx),
  "videoRepo.reject": (payload, ctx) =>
    rejectVideo(deps.doc, deps.doc, deps.videoTable, payload as { id: string; timestamp: number; reason?: string }, ctx),
  "videoRepo.markPublished": (payload, ctx) =>
    markVideoPublished(deps.doc, deps.doc, deps.videoTable, payload as { id: string; youtubeVideoId: string; timestamp: number }, ctx),
  "videoRepo.updatePackage": (payload) =>
    updateVideoPackage(deps.doc, deps.videoTable, payload as Parameters<typeof updateVideoPackage>[2]),
  "videoRepo.startThumbnail": (payload) =>
    startThumbnail(deps.doc, deps.videoTable, payload as { channelId: string; id: string; timestamp: number; runId: string }),
  "videoRepo.claimThumbnail": (payload) =>
    claimThumbnail(deps.doc, deps.videoTable, payload as { channelId: string; id: string; runId: string }),
  "videoRepo.finishThumbnail": (payload) =>
    finishThumbnail(deps.doc, deps.videoTable, payload as { channelId: string; id: string; runId: string }),
  "videoChat.expireThumbnail": (payload) =>
    expireThumbnail(deps.doc, deps.videoTable, videoChatTable, payload as { channelId: string; id: string }),
  "videoRepo.restoreThumbnail": (payload) =>
    restoreThumbnail(deps.doc, deps.doc, deps.videoTable, payload as { channelId: string; id: string; timestamp: number }),
  "videoChat.get": (payload, ctx) => getVideoChat(deps.doc, deps.videoTable, videoChatTable, (payload as { id: string }).id, ctx),
  "videoChat.getMessage": (payload) => getChatMessage(deps.doc, videoChatTable, payload as { id: string; messageId: string }),
  "videoChat.start": (payload) => startChatTurn(deps.doc, deps.videoTable, payload as TurnKey),
  "videoChat.claim": (payload) => claimChatTurn(deps.doc, deps.videoTable, payload as TurnKey),
  "videoChat.end": (payload) => endChatTurn(deps.doc, deps.videoTable, payload as TurnKey),
  "videoChat.add": (payload) => addChatMessage(deps.doc, videoChatTable, payload as Parameters<typeof addChatMessage>[2]),
  "videoChat.reply": (payload) =>
    saveChatReply(deps.doc, deps.videoTable, videoChatTable, payload as Parameters<typeof saveChatReply>[3]),
  "videoChat.mark": (payload) =>
    markChatMessage(deps.doc, videoChatTable, payload as { id: string; messageId: string; mark: "appliedAt" | "revertedAt" }),
  "build.answerChat": (payload, ctx) => answerVideoChat(depsFor(ctx), payload as Parameters<typeof answerVideoChat>[1], ctx),
  "build.chatThumbnail": (payload, ctx) =>
    buildChatThumbnail(depsFor(ctx), payload as { channelId: string; videoId: string; note: string; runId: string }, ctx),
  "drive.archiveVideo": (payload) => archiveVideo(driveDeps, payload as { channelId: string; videoId: string }),
});
