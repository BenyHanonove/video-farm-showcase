// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared env keys, stage resolver, and types
import {
  EnvKey,
  requireStage,
  type ModelCapability,
  type ModelStep,
  type ModelStepConfig,
  type PromptKey,
  type ProviderName,
  type Stage,
} from "@vf/shared";

// Runtime layer handler wrapper and CQRS DynamoDB client interfaces
import { createLayerHandler, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Domain types
import type { ValidatedCatalogModel } from "@vf/ai/domain/catalog/catalog.schema";
import type { SavePromptInput } from "@vf/ai/domain/prompt/prompt.schema";
import type { SelectModelsInput } from "@vf/ai/domain/user/user.schema";

// Infrastructure CQRS read/write repositories, model lists and the channels client
import { aiHasCapability, aiIsModelValid, aiListModels } from "@vf/ai/infrastructure/ai/ai.ops";
import { getCatalogModel, listCatalogModels } from "@vf/ai/infrastructure/catalog/read.repository";
import { putCatalogModel } from "@vf/ai/infrastructure/catalog/write.repository";
import { getOwnedChannel } from "@vf/ai/infrastructure/channel/channel.ops";
import { listEffectiveModels } from "@vf/ai/infrastructure/model/read.repository";
import { putModelSetting } from "@vf/ai/infrastructure/model/write.repository";
import { listPrompts } from "@vf/ai/infrastructure/prompt/read.repository";
import { resetPrompt, savePrompt } from "@vf/ai/infrastructure/prompt/write.repository";
import { getUserSelection } from "@vf/ai/infrastructure/user/read.repository";
import { selectUserModels } from "@vf/ai/infrastructure/user/write.repository";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const ssm = new SSMClient({});

const selectionTable = process.env[EnvKey.AiSelectionTableName] ?? "";
const catalogTable = process.env[EnvKey.AiCatalogTableName] ?? "";
const channelModelTable = process.env[EnvKey.AiChannelModelTableName] ?? "";
const promptTable = process.env[EnvKey.AiPromptTableName] ?? "";
const userTables = { selection: selectionTable, catalog: catalogTable };
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]ai-infrastructure
export const handler = createLayerHandler({
  "channelRead.get": (payload, ctx) => getOwnedChannel(undefined, stage, (payload as { id: string }).id, ctx),
  "modelRepo.put": (payload, ctx) =>
    putModelSetting(writeClient, channelModelTable, payload as { channelId: string; step: ModelStep } & ModelStepConfig, ctx),
  "modelRepo.listEffective": (payload, ctx) =>
    listEffectiveModels(readClient, ssm, channelModelTable, stage, (payload as { channelId: string }).channelId, ctx, userTables),
  "modelRepo.isModelValid": (payload) => aiIsModelValid(payload as { provider: ProviderName; model: string }),
  "catalogRepo.put": (payload, ctx) => putCatalogModel(writeClient, catalogTable, payload as ValidatedCatalogModel, ctx),
  "catalogRead.get": (payload, ctx) => getCatalogModel(readClient, catalogTable, (payload as { modelId: string }).modelId, ctx),
  "catalogRead.list": (_payload, ctx) => listCatalogModels(readClient, catalogTable, ctx),
  "userRepo.selectModels": (payload, ctx) => selectUserModels(writeClient, selectionTable, payload as SelectModelsInput, ctx),
  "userRead.get": (_payload, ctx) => getUserSelection(readClient, selectionTable, ctx),
  "promptRead.list": (_payload, ctx) => listPrompts(readClient, promptTable, ctx),
  "promptRepo.save": (payload, ctx) => savePrompt(writeClient, promptTable, payload as SavePromptInput, ctx),
  "promptRepo.reset": (payload, ctx) => resetPrompt(writeClient, promptTable, payload as { key: PromptKey }, ctx),
  "ai.hasCapability": (payload) => aiHasCapability(payload as { modelId: string; capability: ModelCapability }),
  "ai.listModels": (payload) => aiListModels((payload ?? {}) as { output?: string }),
});
