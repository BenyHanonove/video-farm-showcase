// Shared invoker port and response types
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Drive response contract
import type { DriveStatusDto } from "@vf/channels/domain/drive/drive.schema";

// Whether the caller's Google Drive is linked and since when (read-only); the stored credentials decide, not the date
export async function driveStatusQuery(invoker: Invoker, ctx: RequestContext): Promise<LayerResponse<DriveStatusDto>> {
  const link = await invoker.call<{ linked: boolean }>("infrastructure", "userDrive.status", {}, ctx);
  if (!link.ok) return link;
  if (!link.data.linked) return ok({ connected: false, hasClientId: false });

  const date = await invoker.call<{ linkedAt?: number }>("infrastructure", "userRead.driveLinkedAt", {}, ctx);
  if (!date.ok) return date;
  const { linkedAt } = date.data;
  return ok({ connected: true, ...(linkedAt === undefined ? {} : { connectedAt: linkedAt }), hasClientId: true });
}
