// External AWS SSM SDK client for default model settings
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Shared types and helpers
import {
  DomainException,
  err,
  ok,
  parseJsonValue,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type ModelStep,
  type ModelStepConfig,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Provider stage policy
import { assertProviderAllowed } from "@vf/providers";

// Runtime CQRS read model
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Domain model step list, stored default and table schema
import { MODEL_STEPS } from "@vf/ai/domain/model/model.rules";
import { AiChannelModelTableSchema, StepDefaultSchema, type AiChannelModelRecord } from "@vf/ai/domain/model/model.schema";

// Selection of the user
import { resolveUserModel, type UserModelTables } from "@vf/ai/infrastructure/model/userModel.helper";

export interface EffectiveModelSetting extends ModelStepConfig {
  step: ModelStep;
  source: "channel" | "user" | "default";
  timestamp?: number;
}

// Stored JSON of a default, or null when it is not JSON
function parseDefault(raw: string): JsonValue {
  try {
    return parseJsonValue(raw);
  } catch {
    return null;
  }
}

// Resolve a single step's effective model config (owner-scoped channel override, then the user's selection, then the SSM default)
export async function resolveModelStep(
  client: DynamoReadClient,
  ssm: SSMClient,
  tableName: string,
  stage: Stage,
  channelId: string | undefined,
  step: ModelStep,
  ctx: RequestContext,
  userTables?: UserModelTables,
): Promise<LayerResponse<EffectiveModelSetting>> {
  const model = new DynamoReadModel(client, tableName, AiChannelModelTableSchema);
  const res = channelId === undefined ? ok(null) : await model.get({ channelId, step });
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
    const parsed = StepDefaultSchema.safeParse(parseDefault(param.Parameter.Value));
    if (!parsed.success) return err("Upstream", `The default model of step "${step}" is invalid`);
    assertProviderAllowed(parsed.data.provider, stage);
    const { fallbackModel, ...setting } = parsed.data;
    return ok({ step, ...setting, ...(fallbackModel ? { fallbackModel } : {}), source: "default" });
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

// List effective settings for all 11 model steps (ignoring overrides owned by other users)
export async function listEffectiveModels(
  client: DynamoReadClient,
  ssm: SSMClient,
  tableName: string,
  stage: Stage,
  channelId: string,
  ctx: RequestContext,
  userTables?: UserModelTables,
): Promise<LayerResponse<EffectiveModelSetting[]>> {
  const model = new DynamoReadModel(client, tableName, AiChannelModelTableSchema);
  const q = await model.query({
    KeyConditionExpression: "channelId = :cid",
    ExpressionAttributeValues: { ":cid": channelId },
  });
  if (!q.ok) return q;

  const overrides = new Map<ModelStep, AiChannelModelRecord>();
  for (const row of q.data.items) {
    if (row.owner === ctx.ownerId) {
      overrides.set(row.step, row);
    }
  }

  const results: EffectiveModelSetting[] = [];
  for (const step of MODEL_STEPS) {
    const hit = overrides.get(step);
    if (hit) {
      results.push({
        step,
        provider: hit.provider,
        model: hit.model,
        params: hit.params as JsonObject,
        ...(hit.fallbackModel ? { fallbackModel: hit.fallbackModel } : {}),
        source: "channel",
        timestamp: hit.timestamp,
      });
      continue;
    }
    // A broken user selection or default fails the list; only a missing stage default skips the step
    if (userTables) {
      const selected = await resolveUserModel(client, userTables, ctx.ownerId, step);
      if (!selected.ok) return selected;
      if (selected.data) {
        results.push({ step, ...selected.data, source: "user" });
        continue;
      }
    }
    const resolved = await resolveModelStep(client, ssm, tableName, stage, channelId, step, ctx);
    if (resolved.ok) results.push(resolved.data);
    else if (resolved.error.type === "Upstream") return resolved;
  }
  return ok(results);
}
