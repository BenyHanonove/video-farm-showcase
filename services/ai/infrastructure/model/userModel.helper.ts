// Shared model capability mapping and response contract
import {
  capabilityForStep,
  err,
  MODEL_CAPABILITIES,
  ok,
  type LayerResponse,
  type ModelStep,
  type ModelStepConfig,
} from "@vf/shared";

// Runtime CQRS read model
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Table schemas
import { AiCatalogTableSchema } from "@vf/ai/domain/catalog/catalog.schema";
import { AiSelectionTableSchema } from "@vf/ai/domain/user/user.schema";

// Names of the two tables holding a user's selection and model catalog
export interface UserModelTables {
  selection: string;
  catalog: string;
}

// Resolve the user's selected model for a step (or for video clips), or null when nothing is selected for its capability
export async function resolveUserModel(
  client: DynamoReadClient,
  tables: UserModelTables,
  userId: string,
  step: ModelStep | "video",
): Promise<LayerResponse<ModelStepConfig | null>> {
  const capability = step === "video" ? step : capabilityForStep(step);
  const selection = await new DynamoReadModel(client, tables.selection, AiSelectionTableSchema).get({ userId });
  if (!selection.ok) return selection;
  const modelId = selection.data?.[MODEL_CAPABILITIES[capability].field];
  if (!modelId) return ok(null);

  const entry = await new DynamoReadModel(client, tables.catalog, AiCatalogTableSchema).get({ owner: userId, modelId });
  if (!entry.ok) return entry;
  // Never fall back silently from a model the user picked
  if (!entry.data?.enabled) {
    return err("Validation", `Selected model "${modelId}" is missing from your catalog or disabled`);
  }
  if (entry.data.capability !== capability) {
    return err("Validation", `Selected model "${modelId}" is a ${entry.data.capability} model and cannot serve step ${step}`);
  }
  return ok({ provider: "openrouter", model: modelId, params: {} });
}
