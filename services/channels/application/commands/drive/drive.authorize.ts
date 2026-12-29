// Shared DTO validation and invoker port types
import { parseInputDto, type Invoker, type JsonObject, type LayerResponse, type RequestContext } from "@vf/shared";

// Drive request contract
import { AuthorizeDriveRequestSchema, type DriveConsentDto } from "@vf/channels/domain/drive/drive.schema";

// Start linking the caller's Google Drive and return Google's consent page
export async function authorizeDriveCommand(invoker: Invoker, input: JsonObject, ctx: RequestContext): Promise<LayerResponse<DriveConsentDto>> {
  const parsed = parseInputDto(AuthorizeDriveRequestSchema, input, "AuthorizeDriveRequest");
  if (!parsed.ok) return parsed;
  return invoker.call("infrastructure", "userDrive.authorize", parsed.data, ctx);
}
