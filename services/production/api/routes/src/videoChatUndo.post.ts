// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { VideoChatChangeDtoSchema } from "@vf/production/domain/production.contract";

// POST /videos/:id/chat/:messageId/undo — put back what an applied change replaced
export const videoChatUndoPostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/chat/:messageId/undo",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    const messageId = pathId(params.messageId);
    if (!id || !messageId) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "production.command.undoChat", { id, messageId }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(VideoChatChangeDtoSchema, res.data as z.input<typeof VideoChatChangeDtoSchema>, "VideoChatChangeDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Change undone", out.data);
  },
};
