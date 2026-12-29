// Shared response helpers, request context, and table schema
import { ok, UserSettingsTableSchema, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing UserSettingsTableSchema validation
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Public DTO type
import type { UserSettingsDto } from "@vf/channels/domain/user/user.schema";

// Fetch the caller's settings, defaulting to no key when there is no row
export async function getUserSettings(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<UserSettingsDto>> {
  const model = new DynamoReadModel(client, tableName, UserSettingsTableSchema);
  const res = await model.get({ userId: ctx.ownerId });
  if (!res.ok) return res;
  if (res.data === null) return ok({ hasOpenRouterKey: false });
  const { userId: _userId, driveLinkedAt: _driveLinkedAt, ...dto } = res.data;
  void _userId;
  void _driveLinkedAt;
  return ok(dto);
}

// When the caller linked Google Drive, if they did
export async function getDriveLinkedAt(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<{ linkedAt?: number }>> {
  const res = await new DynamoReadModel(client, tableName, UserSettingsTableSchema).get({ userId: ctx.ownerId });
  if (!res.ok) return res;
  return ok(res.data?.driveLinkedAt === undefined ? {} : { linkedAt: res.data.driveLinkedAt });
}
