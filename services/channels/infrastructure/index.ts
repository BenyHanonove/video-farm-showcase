// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys, stage resolver, and types
import { EnvKey, requireStage, type JsonValue, type LastEditor, type ModelCapability, type ModelStep, type ModelStepConfig, type PromptKey, type ProviderName, type RequestContext, type Stage } from "@vf/shared";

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

// Domain types
import type { AuthorizeDriveInput, CompleteDriveInput } from "@vf/channels/domain/drive/drive.schema";
import type { SelectModelsInput } from "@vf/channels/domain/user/user.schema";
import type { ValidatedCatalogModel } from "@vf/channels/domain/catalog/catalog.schema";
import type { CreateArtStyleRequest, UpdateArtStyleInput } from "@vf/channels/domain/artStyle/artStyle.schema";
import type { SavePromptInput } from "@vf/channels/domain/prompt/prompt.schema";
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto, ChannelStatusAction, UpdateChannelInput, ValidatedCreateChannel } from "@vf/channels/domain/channel/channel.types";

// Infrastructure CQRS read/write repositories and AI operations
import { getArtStyle, listArtStyles } from "@vf/channels/infrastructure/artStyle/read.repository";
import { deleteArtStyle, putArtStyle, updateArtStyle } from "@vf/channels/infrastructure/artStyle/write.repository";
import {
  getCatalogModel,
  listCatalogModels,
} from "@vf/channels/infrastructure/catalog/read.repository";
import { putCatalogModel } from "@vf/channels/infrastructure/catalog/write.repository";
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
  listEffectiveModels,
  resolveModelStep,
} from "@vf/channels/infrastructure/model/read.repository";
import { putModelSetting } from "@vf/channels/infrastructure/model/write.repository";
import { listPrompts } from "@vf/channels/infrastructure/prompt/read.repository";
import { resetPrompt, savePrompt } from "@vf/channels/infrastructure/prompt/write.repository";
import {
  aiGenerateBible,
  aiHasCapability,
  aiIsModelValid,
  aiListModels,
  aiReviseBible,
  publishChannelEvent,
} from "@vf/channels/infrastructure/ai/ai.ops";
import { authorizeDrive, completeDrive, disconnectDrive, getDriveLink, type DriveLinkDeps } from "@vf/channels/infrastructure/drive/driveLink.ops";
import { getUserKeyStatus, deleteUserKey, saveUserKey } from "@vf/channels/infrastructure/key/key.ops";
import { getDriveLinkedAt, getUserSettings } from "@vf/channels/infrastructure/user/read.repository";
import { selectUserModels, setDriveLinkedAt, setHasOpenRouterKey } from "@vf/channels/infrastructure/user/write.repository";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const ssm = new SSMClient({});
const events = new EventBridgeClient({});

const channelTable = process.env[EnvKey.ChannelTableName] ?? "";
const modelTable = process.env[EnvKey.ModelTableName] ?? "";
const catalogTable = process.env[EnvKey.ModelCatalogTableName] ?? "";
const userSettingsTable = process.env[EnvKey.UserSettingsTableName] ?? "";
const userTables = { settings: userSettingsTable, catalog: catalogTable };
const artStyleTable = process.env[EnvKey.ArtStyleTableName] ?? "";
const promptTable = process.env[EnvKey.PromptTableName] ?? "";
const busName = process.env[EnvKey.EventBusName] ?? "";
const stage: Stage = requireStage(process.env[EnvKey.Stage]);
const secretReader = createSsmSecureReader(ssm);
const cachedSecretReader = createCachedReader(secretReader);
const driveDeps: DriveLinkDeps = { ssm, read: secretReader, stage, fetch: globalThis.fetch };
// Key resolver for the calling user (own key, else the stage key)
const keyResolverFor = (ctx: RequestContext) => (provider: ProviderName) =>
  resolveProviderKey(provider, stage, cachedSecretReader, ctx.ownerId);
// The calling user's own instructions for a prompt
const instructionsFor = (ctx: RequestContext, key: PromptKey) =>
  resolvePrompt({ client: readClient, table: promptTable }, ctx.ownerId, key);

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
  "artStyleRead.get": (payload, ctx) => getArtStyle(readClient, artStyleTable, (payload as { id: string }).id, ctx),
  "artStyleRead.list": (_payload, ctx) => listArtStyles(readClient, artStyleTable, ctx),
  "artStyleRepo.put": (payload, ctx) => putArtStyle(writeClient, artStyleTable, payload as CreateArtStyleRequest, ctx),
  "artStyleRepo.update": (payload, ctx) =>
    updateArtStyle(writeClient, readClient, artStyleTable, payload as UpdateArtStyleInput, ctx),
  "artStyleRepo.delete": (payload, ctx) => deleteArtStyle(writeClient, artStyleTable, payload as { id: string }, ctx),
  "promptRead.list": (_payload, ctx) => listPrompts(readClient, promptTable, ctx),
  "promptRepo.save": (payload, ctx) => savePrompt(writeClient, promptTable, payload as SavePromptInput, ctx),
  "promptRepo.reset": (payload, ctx) => resetPrompt(writeClient, promptTable, payload as { key: PromptKey }, ctx),
  "modelRepo.put": (payload, ctx) =>
    putModelSetting(writeClient, modelTable, payload as { channelId: string; step: ModelStep } & ModelStepConfig, ctx),
  "modelRepo.resolveStep": (payload, ctx) => {
    const p = payload as { channelId: string; step: ModelStep };
    return resolveModelStep(readClient, ssm, modelTable, stage, p.channelId, p.step, ctx, userTables);
  },
  "modelRepo.listEffective": (payload, ctx) =>
    listEffectiveModels(readClient, ssm, modelTable, stage, (payload as { channelId: string }).channelId, ctx, userTables),
  "modelRepo.isModelValid": (payload) =>
    aiIsModelValid(payload as { provider: "mock" | "openrouter"; model: string }),
  "catalogRepo.put": (payload, ctx) =>
    putCatalogModel(writeClient, catalogTable, payload as ValidatedCatalogModel, ctx),
  "catalogRead.get": (payload, ctx) =>
    getCatalogModel(readClient, catalogTable, (payload as { modelId: string }).modelId, ctx),
  "catalogRead.list": (_payload, ctx) => listCatalogModels(readClient, catalogTable, ctx),
  "userRepo.selectModels": (payload, ctx) =>
    selectUserModels(writeClient, userSettingsTable, payload as SelectModelsInput, ctx),
  "userRepo.setHasOpenRouterKey": (_payload, ctx) => setHasOpenRouterKey(writeClient, userSettingsTable, ctx),
  "userRepo.clearHasOpenRouterKey": (_payload, ctx) => setHasOpenRouterKey(writeClient, userSettingsTable, ctx, false),
  "userKey.save": (payload, ctx) => saveUserKey(ssm, stage, (payload as { apiKey: string }).apiKey, ctx),
  // Uncached, so a key that was just replaced is the one reported
  "userKey.delete": (_payload, ctx) => deleteUserKey(ssm, stage, ctx),
  "userKey.status": (_payload, ctx) => getUserKeyStatus(secretReader, stage, ctx),
  "userRepo.setDriveLinkedAt": (payload, ctx) =>
    setDriveLinkedAt(writeClient, userSettingsTable, ctx, (payload as { linkedAt: number }).linkedAt),
  "userRepo.clearDriveLinkedAt": (_payload, ctx) => setDriveLinkedAt(writeClient, userSettingsTable, ctx),
  "userDrive.authorize": (payload, ctx) => authorizeDrive(driveDeps, payload as AuthorizeDriveInput, ctx),
  "userDrive.complete": (payload, ctx) => completeDrive(driveDeps, payload as CompleteDriveInput, ctx),
  "userDrive.disconnect": (_payload, ctx) => disconnectDrive(driveDeps, ctx),
  "userDrive.status": (_payload, ctx) => getDriveLink(driveDeps, ctx),
  "userRead.driveLinkedAt": (_payload, ctx) => getDriveLinkedAt(readClient, userSettingsTable, ctx),
  "userRead.get": (_payload, ctx) => getUserSettings(readClient, userSettingsTable, ctx),
  "ai.hasCapability": (payload) => aiHasCapability(payload as { modelId: string; capability: ModelCapability }),
  "ai.generateBible": async (payload, ctx) =>
    aiGenerateBible(
      {
        ...(payload as { channel: ChannelDto; hint?: string; setting: ModelStepConfig }),
        instructions: await instructionsFor(ctx, "bible"),
      },
      keyResolverFor(ctx),
    ),
  "ai.reviseBible": async (payload, ctx) =>
    aiReviseBible(
      {
        ...(payload as { currentBible: ChannelBible; comment: string; setting: ModelStepConfig }),
        instructions: await instructionsFor(ctx, "bibleRevision"),
      },
      keyResolverFor(ctx),
    ),
  "ai.listModels": (payload) => aiListModels((payload ?? {}) as { output?: string }),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: JsonValue | object };
    return publishChannelEvent(events, busName, p.detailType, p.detail);
  },
  "jobs.dispatch": (payload) => publishChannelEvent(events, busName, "channels.job.requested", payload),
});
