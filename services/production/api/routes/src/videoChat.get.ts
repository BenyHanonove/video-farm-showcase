// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper and chat contract
import { ChatThreadDtoSchema, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// GET /videos/:id/chat — the chat thread, polled while an answer is pending
export const videoChatGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos/:id/chat",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "production.query.getChat", { id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChatThreadDtoSchema, res.data as z.input<typeof ChatThreadDtoSchema>, "ChatThreadDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Chat retrieved", out.data);
  },
};
