// Shared capability map, response helpers, request context, and table schema
import {
  err,
  MODEL_CAPABILITIES,
  ok,
  UserSettingsTableSchema,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Runtime CQRS write model enforcing UserSettingsTableSchema validation on returned attributes
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Domain DTO and input types
import type { SelectModelsInput, UserSettingsDto } from "@vf/channels/domain/user/user.schema";

// Set the chosen active models and narration voice, leaving the key flag untouched on existing rows
export async function selectUserModels(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: SelectModelsInput,
  ctx: RequestContext,
): Promise<LayerResponse<UserSettingsDto>> {
  const sets: string[] = [];
  const values: Record<string, string | number | boolean> = { ":noKey": false, ":now": Date.now() };
  for (const { field } of Object.values(MODEL_CAPABILITIES)) {
    const modelId = input[field];
    if (modelId === undefined) continue;
    sets.push(`${field} = :${field}`);
    values[`:${field}`] = modelId;
  }
  if (input.speechVoice !== undefined) {
    sets.push("speechVoice = :speechVoice");
    values[":speechVoice"] = input.speechVoice;
  }
  sets.push("hasOpenRouterKey = if_not_exists(hasOpenRouterKey, :noKey)", "updatedAt = :now");

  const model = new DynamoWriteModel(writeClient, tableName, UserSettingsTableSchema);
  const res = await model.update(
    { userId: ctx.ownerId },
    {
      UpdateExpression: `SET ${sets.join(", ")}`,
      ExpressionAttributeValues: values,
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "User settings were not returned after saving");
  const { userId: _userId, driveLinkedAt: _driveLinkedAt, ...dto } = res.data;
  void _userId;
  void _driveLinkedAt;
  return ok(dto);
}

// Record whether the caller has a stored key, creating the row when there is none
export async function setHasOpenRouterKey(
  writeClient: DynamoWriteClient,
  tableName: string,
  ctx: RequestContext,
  hasKey = true,
): Promise<LayerResponse<{ hasOpenRouterKey: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, UserSettingsTableSchema);
  const res = await model.update(
    { userId: ctx.ownerId },
    {
      UpdateExpression: "SET hasOpenRouterKey = :hasKey, updatedAt = :now",
      ExpressionAttributeValues: { ":hasKey": hasKey, ":now": Date.now() },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  return ok({ hasOpenRouterKey: hasKey });
}

// Record when the caller linked Google Drive, or clear it without a date
export async function setDriveLinkedAt(
  writeClient: DynamoWriteClient,
  tableName: string,
  ctx: RequestContext,
  linkedAt?: number,
): Promise<LayerResponse<{ linkedAt?: number }>> {
  const base = "hasOpenRouterKey = if_not_exists(hasOpenRouterKey, :noKey), updatedAt = :now";
  const model = new DynamoWriteModel(writeClient, tableName, UserSettingsTableSchema);
  const res = await model.update(
    { userId: ctx.ownerId },
    {
      UpdateExpression: linkedAt === undefined ? `SET ${base} REMOVE driveLinkedAt` : `SET driveLinkedAt = :linkedAt, ${base}`,
      ExpressionAttributeValues: { ":noKey": false, ":now": Date.now(), ...(linkedAt === undefined ? {} : { ":linkedAt": linkedAt }) },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  return ok(linkedAt === undefined ? {} : { linkedAt });
}
