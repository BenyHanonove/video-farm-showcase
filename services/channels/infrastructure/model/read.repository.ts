// External AWS SSM SDK client for default model settings
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Shared types and helpers
import {
  DomainException,
  err,
  ok,
  type JsonObject,
  type LayerResponse,
  type ModelStep,
  type ModelStepConfig,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Provider stage policy
import { assertProviderAllowed } from "@vf/providers";

// Runtime CQRS read model and user model resolution
import { DynamoReadModel, resolveUserModel, type DynamoReadClient, type UserModelTables } from "@vf/runtime";

// Table schema
import { ModelSettingTableSchema } from "@vf/channels/domain/model/model.schema";

interface EffectiveModelSetting extends ModelStepConfig {
  step: ModelStep;
  source: "channel" | "user" | "default";
  timestamp?: number;
}

// Resolve a single step's effective model config (owner-scoped channel override, then the user's selection, then the SSM default)
export async function resolveModelStep(
  client: DynamoReadClient,
  ssm: SSMClient,
  tableName: string,
  stage: Stage,
  channelId: string,
  step: ModelStep,
  ctx: RequestContext,
  userTables?: UserModelTables,
): Promise<LayerResponse<EffectiveModelSetting>> {
  const model = new DynamoReadModel(client, tableName, ModelSettingTableSchema);
  const res = await model.get({ channelId, step });
  if (!res.ok) return res;

  if (res.data !== null && res.data.owner === ctx.ownerId) {
    const rec = res.data;
    try {
      assertProviderAllowed(rec.provider, stage);
    } catch (error) {
      if (error instanceof DomainException) return err(error.type, error.message);
      throw error;
    }
    return ok({
      step,
      provider: rec.provider,
      model: rec.model,
      params: rec.params as JsonObject,
      ...(rec.fallbackModel ? { fallbackModel: rec.fallbackModel } : {}),
      source: "channel",
      timestamp: rec.timestamp,
    });
  }

  if (userTables) {
    const selected = await resolveUserModel(client, userTables, ctx.ownerId, step);
    if (!selected.ok) return selected;
    if (selected.data) return ok({ step, ...selected.data, source: "user" });
  }

  try {
    const param = await ssm.send(new GetParameterCommand({ Name: `/vf/${stage}/defaults/${step}` }));
    if (!param.Parameter?.Value) {
      return err("Validation", `No model setting or default configured for step "${step}"`);
    }
    const parsed = JSON.parse(param.Parameter.Value) as ModelStepConfig;
    assertProviderAllowed(parsed.provider, stage);
    return ok({
      step,
      provider: parsed.provider,
      model: parsed.model,
      params: parsed.params ?? {},
      source: "default",
    });
  } catch (error) {
    if (error instanceof DomainException) {
      return err(error.type, error.message);
    }
    if (error instanceof Error && error.name === "ParameterNotFound") {
      return err("Validation", `No model setting or default configured for step "${step}"`);
    }
    throw error;
  }
}
