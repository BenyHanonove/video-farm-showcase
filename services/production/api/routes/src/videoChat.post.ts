// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers and chat contract
import { ChatMessageDtoSchema, parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import {
  layerErrorToHttp,
  mergePathParams,
  parseJsonBody,
  pathId,
  toHttpResponse,
  type RouteDefinition,
} from "@vf/runtime";

// Production DTO contracts
import { VideoChatRequestSchema } from "@vf/production/domain/production.contract";

// POST /videos/:id/chat — store the owner's message and start answering it
export const videoChatPostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/chat",
  async handler({ event, params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(VideoChatRequestSchema, parsed.data, "VideoChatRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "production.command.sendChat", mergePathParams(dto.data, { id }), ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChatMessageDtoSchema, res.data as z.input<typeof ChatMessageDtoSchema>, "ChatMessageDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.ACCEPTED, "Message sent", out.data);
  },
};
