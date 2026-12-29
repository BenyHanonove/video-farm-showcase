// Shared invoker port types
import { ok, type Invoker, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Drive response contract
import type { DriveDisconnectedDto } from "@vf/channels/domain/drive/drive.schema";

// Unlink the caller's Google Drive, then clear the date in their settings
export async function disconnectDriveCommand(invoker: Invoker, ctx: RequestContext): Promise<LayerResponse<DriveDisconnectedDto>> {
  const removed = await invoker.call<JsonValue>("infrastructure", "userDrive.disconnect", {}, ctx);
  if (!removed.ok) return removed;

  const cleared = await invoker.call<JsonValue>("infrastructure", "userRepo.clearDriveLinkedAt", {}, ctx);
  if (!cleared.ok) return cleared;
  return ok({ connected: false });
}
