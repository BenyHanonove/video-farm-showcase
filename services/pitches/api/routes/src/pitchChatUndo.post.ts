// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import { PitchChatChangeDtoSchema } from "@vf/pitches/domain/pitches.contract";

// POST /pitches/:id/chat/:messageId/undo — put back what an applied change replaced
export const pitchChatUndoPostRoute: RouteDefinition = {
  method: "POST",
  path: "/pitches/:id/chat/:messageId/undo",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    const messageId = pathId(params.messageId);
    if (!id || !messageId) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "pitches.command.undoChat", { id, messageId }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PitchChatChangeDtoSchema, res.data as z.input<typeof PitchChatChangeDtoSchema>, "PitchChatChangeDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Change undone", out.data);
  },
};
