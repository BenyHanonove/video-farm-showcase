// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Drive DTO contracts
import { AuthorizeDriveRequestSchema, DriveConsentDtoSchema } from "@vf/channels/domain/drive/drive.schema";

// POST /me/drive/authorize — start linking or replacing Google Drive
export const authorizeDrivePostRoute: RouteDefinition = {
  method: "POST",
  path: "/me/drive/authorize",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(AuthorizeDriveRequestSchema, parsed.data, "AuthorizeDriveRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "channels.command.authorizeDrive", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(DriveConsentDtoSchema, res.data as z.input<typeof DriveConsentDtoSchema>, "DriveConsentDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Google Drive consent started", out.data);
  },
};
