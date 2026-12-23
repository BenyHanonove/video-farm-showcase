// Shared model capability mapping, table schemas, and response contract
import {
  capabilityForStep,
  err,
  MODEL_CAPABILITIES,
  ModelCatalogTableSchema,
  ok,
  UserSettingsTableSchema,
  type LayerResponse,
  type ModelStep,
  type ModelStepConfig,
} from "@vf/shared";

// CQRS read model
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime/db/index";

// Names of the two tables holding a user's selection and model catalog
export interface UserModelTables {
  settings: string;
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
  const settings = await new DynamoReadModel(client, tables.settings, UserSettingsTableSchema).get({ userId });
  if (!settings.ok) return settings;
  const modelId = settings.data?.[MODEL_CAPABILITIES[capability].field];
  if (!modelId) return ok(null);

  const entry = await new DynamoReadModel(client, tables.catalog, ModelCatalogTableSchema).get({ owner: userId, modelId });
  if (!entry.ok) return entry;
  // Never fall back silently from a model the user picked
  if (!entry.data?.enabled) {
    return err("Validation", `Selected model "${modelId}" is missing from your catalog or disabled`);
  }
  if (entry.data.capability !== capability) {
    return err("Validation", `Selected model "${modelId}" is a ${entry.data.capability} model and cannot serve step ${step}`);
  }
  // The narration voice belongs to the speech selection
  const voice = entry.data.capability === "speech" ? settings.data?.speechVoice : undefined;
  return ok({ provider: "openrouter", model: modelId, params: voice ? { voice } : {} });
}
