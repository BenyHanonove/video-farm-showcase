// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Drive DTO contracts
import { CompleteDriveRequestSchema, DriveConnectedDtoSchema } from "@vf/channels/domain/drive/drive.schema";

// POST /me/drive/complete — finish the link with what Google sent to the dashboard
export const completeDrivePostRoute: RouteDefinition = {
  method: "POST",
  path: "/me/drive/complete",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(CompleteDriveRequestSchema, parsed.data, "CompleteDriveRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "channels.command.completeDrive", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(DriveConnectedDtoSchema, res.data as z.input<typeof DriveConnectedDtoSchema>, "DriveConnectedDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Google Drive connected", out.data);
  },
};
