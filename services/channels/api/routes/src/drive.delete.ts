// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Drive DTO contracts
import { DriveDisconnectedDtoSchema } from "@vf/channels/domain/drive/drive.schema";

// DELETE /me/drive — unlink the caller's Google Drive
export const deleteDriveRoute: RouteDefinition = {
  method: "DELETE",
  path: "/me/drive",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.command.disconnectDrive", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(DriveDisconnectedDtoSchema, res.data as z.input<typeof DriveDisconnectedDtoSchema>, "DriveDisconnectedDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Google Drive disconnected", out.data);
  },
};
