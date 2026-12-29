// Shared response helpers and request context
import { ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing AccountSettingsTableSchema validation
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Account settings table schema
import { AccountSettingsTableSchema } from "@vf/account/domain/user/user.schema";

// When the caller linked Google Drive, if they did
export async function getDriveLinkedAt(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<{ linkedAt?: number }>> {
  const res = await new DynamoReadModel(client, tableName, AccountSettingsTableSchema).get({ userId: ctx.ownerId });
  if (!res.ok) return res;
  return ok(res.data?.driveLinkedAt === undefined ? {} : { linkedAt: res.data.driveLinkedAt });
}
