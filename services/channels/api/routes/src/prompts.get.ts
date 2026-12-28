// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Prompt DTO contract
import { PromptDtoSchema } from "@vf/channels/domain/prompt/prompt.schema";

const PromptDtoListSchema = z.array(PromptDtoSchema);

// GET /prompts — every editable prompt with the caller's text or the default
export const listPromptsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/prompts",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.prompts", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PromptDtoListSchema, res.data as z.input<typeof PromptDtoListSchema>, "PromptDto[]");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Prompts retrieved", out.data);
  },
};
