// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Prompt key rule and DTO contract
import { parsePromptKey } from "@vf/channels/domain/prompt/prompt.rules";
import { PromptDtoSchema } from "@vf/channels/domain/prompt/prompt.schema";

// DELETE /prompts/:key — return one prompt to its default
export const resetPromptDeleteRoute: RouteDefinition = {
  method: "DELETE",
  path: "/prompts/:key",
  async handler({ params, invoker, ctx }) {
    const key = parsePromptKey(params.key);
    if (!key) return toHttpResponse(StatusCodes.NOT_FOUND, "Unknown prompt", null);

    const res = await invoker.call("application", "channels.command.resetPrompt", { key }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PromptDtoSchema, res.data as z.input<typeof PromptDtoSchema>, "PromptDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Prompt reset", out.data);
  },
};
