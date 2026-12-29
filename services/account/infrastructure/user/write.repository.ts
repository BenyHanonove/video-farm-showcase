// Shared response helpers and request context
import { ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS write model enforcing AccountSettingsTableSchema validation on returned attributes
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Account settings table schema
import { AccountSettingsTableSchema } from "@vf/account/domain/user/user.schema";

// Record whether the caller has a stored key, creating the row when there is none
export async function setHasOpenRouterKey(
  writeClient: DynamoWriteClient,
  tableName: string,
  ctx: RequestContext,
  hasKey = true,
): Promise<LayerResponse<{ hasOpenRouterKey: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, AccountSettingsTableSchema);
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
  const model = new DynamoWriteModel(writeClient, tableName, AccountSettingsTableSchema);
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
