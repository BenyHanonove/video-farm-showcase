// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { SaveScriptRequestSchema, ScriptDtoSchema } from "@vf/production/domain/production.contract";

// Validated path id
import { videoIdFromPath } from "@vf/production/api/routes/src/videoPath.helper";

// A long script with its pictures is larger than the default body limit
const MAX_SCRIPT_BODY_BYTES = 1_000_000;

// PUT /videos/:id/script — save the whole scene list of a waiting script
export const videoScriptPutRoute: RouteDefinition = {
  method: "PUT",
  path: "/videos/:id/script",
  async handler({ event, params, invoker, ctx }) {
    const vid = videoIdFromPath(params.id);
    if (!vid.ok) return vid.response;
    const parsed = parseJsonBody(event.body, { maxBytes: MAX_SCRIPT_BODY_BYTES });
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(SaveScriptRequestSchema, parsed.data, "SaveScriptRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "production.command.saveScript", { id: vid.id, ...dto.data }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ScriptDtoSchema, res.data as z.input<typeof ScriptDtoSchema>, "ScriptDto");
    if (!out.ok) return layerErrorToHttp(out);
    return toHttpResponse(StatusCodes.OK, "Script saved", out.data);
  },
};
