// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto, type JsonObject } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, mergePathParams, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Prompt key rule and DTO contracts
import { parsePromptKey } from "@vf/channels/domain/prompt/prompt.rules";
import { PromptDtoSchema, SavePromptRequestSchema } from "@vf/channels/domain/prompt/prompt.schema";

// PUT /prompts/:key — replace the instructions of one prompt
export const savePromptPutRoute: RouteDefinition = {
  method: "PUT",
  path: "/prompts/:key",
  async handler({ event, params, invoker, ctx }) {
    const key = parsePromptKey(params.key);
    if (!key) return toHttpResponse(StatusCodes.NOT_FOUND, "Unknown prompt", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(SavePromptRequestSchema, parsed.data, "SavePromptRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "channels.command.savePrompt",
      mergePathParams(dto.data as JsonObject, { key }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PromptDtoSchema, res.data as z.input<typeof PromptDtoSchema>, "PromptDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Prompt saved", out.data);
  },
};
