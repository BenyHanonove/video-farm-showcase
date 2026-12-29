// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Drive DTO contracts
import { DriveStatusDtoSchema } from "@vf/channels/domain/drive/drive.schema";

// GET /me/drive — whether the caller's Google Drive is linked
export const getDriveGetRoute: RouteDefinition = {
  method: "GET",
  path: "/me/drive",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.driveStatus", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(DriveStatusDtoSchema, res.data as z.input<typeof DriveStatusDtoSchema>, "DriveStatusDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Google Drive status retrieved", out.data);
  },
};
