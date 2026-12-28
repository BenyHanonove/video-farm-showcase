// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { VideoChatChangeDtoSchema } from "@vf/production/domain/production.contract";

// POST /videos/:id/chat/:messageId/apply — make the proposed change
export const videoChatApplyPostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/chat/:messageId/apply",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    const messageId = pathId(params.messageId);
    if (!id || !messageId) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "production.command.applyChat", { id, messageId }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(VideoChatChangeDtoSchema, res.data as z.input<typeof VideoChatChangeDtoSchema>, "VideoChatChangeDto");
    if (!out.ok) return layerErrorToHttp(out);

    // A new thumbnail is drawn in a job
    const { pending } = out.data;
    return toHttpResponse(pending ? StatusCodes.ACCEPTED : StatusCodes.OK, pending ? "Change started" : "Change applied", out.data);
  },
};
