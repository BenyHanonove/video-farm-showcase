// External AWS DynamoDB and SSM SDK clients
import { GetCommand, PutCommand, QueryCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Shared types and helpers
import { err, ok, type LayerResponse, type ModelStep, type ModelStepConfig, type Stage } from "@vf/shared";

// Domain model step list
import { MODEL_STEPS } from "@vf/channels/domain/channel";

export interface ModelSettingRecord extends ModelStepConfig {
  channelId: string;
  step: ModelStep;
  timestamp: number;
}

export interface EffectiveModelSetting extends ModelStepConfig {
  step: ModelStep;
  source: "channel" | "default";
  timestamp?: number;
}

// Save a per-channel model override in the ModelSetting table
export async function putModelSetting(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; step: ModelStep } & ModelStepConfig,
): Promise<LayerResponse<ModelSettingRecord>> {
  const record: ModelSettingRecord = {
    channelId: input.channelId,
    step: input.step,
    provider: input.provider,
    model: input.model,
    params: input.params ?? {},
    ...(input.fallbackModel ? { fallbackModel: input.fallbackModel } : {}),
    timestamp: Date.now(),
  };
  await doc.send(new PutCommand({ TableName: tableName, Item: record }));
  return ok(record);
}

// Resolve a single step's effective model config (channel override else SSM default)
export async function resolveModelStep(
  doc: DynamoDBDocumentClient,
  ssm: SSMClient,
  tableName: string,
  stage: Stage,
  channelId: string,
  step: ModelStep,
): Promise<LayerResponse<EffectiveModelSetting>> {
  const item = await doc.send(
    new GetCommand({
      TableName: tableName,
      Key: { channelId, step },
    }),
  );
  if (item.Item) {
    const rec = item.Item as ModelSettingRecord;
    return ok({
      step,
      provider: rec.provider,
      model: rec.model,
      params: rec.params ?? {},
      ...(rec.fallbackModel ? { fallbackModel: rec.fallbackModel } : {}),
      source: "channel",
      timestamp: rec.timestamp,
    });
  }

  try {
    const param = await ssm.send(new GetParameterCommand({ Name: `/vf/${stage}/defaults/${step}` }));
    if (!param.Parameter?.Value) {
      return err("Validation", `No model setting or default configured for step "${step}"`);
    }
    const parsed = JSON.parse(param.Parameter.Value) as ModelStepConfig;
    return ok({
      step,
      provider: parsed.provider,
      model: parsed.model,
      params: parsed.params ?? {},
      source: "default",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "ParameterNotFound") {
      return err("Validation", `No model setting or default configured for step "${step}"`);
    }
    throw error;
  }
}

// List effective settings for all 11 model steps
export async function listEffectiveModels(
  doc: DynamoDBDocumentClient,
  ssm: SSMClient,
  tableName: string,
  stage: Stage,
  channelId: string,
): Promise<LayerResponse<EffectiveModelSetting[]>> {
  const q = await doc.send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: "channelId = :cid",
      ExpressionAttributeValues: { ":cid": channelId },
    }),
  );
  const overrides = new Map<ModelStep, ModelSettingRecord>();
  for (const row of (q.Items ?? []) as ModelSettingRecord[]) {
    overrides.set(row.step, row);
  }

  const results: EffectiveModelSetting[] = [];
  for (const step of MODEL_STEPS) {
    const hit = overrides.get(step);
    if (hit) {
      results.push({
        step,
        provider: hit.provider,
        model: hit.model,
        params: hit.params ?? {},
        ...(hit.fallbackModel ? { fallbackModel: hit.fallbackModel } : {}),
        source: "channel",
        timestamp: hit.timestamp,
      });
      continue;
    }
    const resolved = await resolveModelStep(doc, ssm, tableName, stage, channelId, step);
    if (resolved.ok) results.push(resolved.data);
  }
  return ok(results);
}
