// Shared DTO validation, logger and invoker port types
import { logger, ok, parseInputDto, type Invoker, type JsonObject, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Drive request contract
import { CompleteDriveRequestSchema, type DriveConnectedDto } from "@vf/channels/domain/drive/drive.schema";

// Finish linking the caller's Google Drive, then record the date in their settings
export async function completeDriveCommand(invoker: Invoker, input: JsonObject, ctx: RequestContext): Promise<LayerResponse<DriveConnectedDto>> {
  const parsed = parseInputDto(CompleteDriveRequestSchema, input, "CompleteDriveRequest");
  if (!parsed.ok) return parsed;

  const linked = await invoker.call<{ linkedAt: number }>("infrastructure", "userDrive.complete", parsed.data, ctx);
  if (!linked.ok) return linked;

  // The code is spent and Drive works, so a missing date must not look like a failed link
  const dated = await invoker.call<JsonValue>("infrastructure", "userRepo.setDriveLinkedAt", linked.data, ctx);
  if (!dated.ok) logger.warn("Drive is linked but its date was not saved", { requestId: ctx.requestId, type: dated.error.type });
  return ok({ connected: true, connectedAt: linked.data.linkedAt });
}
