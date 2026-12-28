// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { ScriptDtoSchema } from "@vf/production/domain/production.contract";

// Validated path id
import { videoIdFromPath } from "@vf/production/api/routes/src/videoPath.helper";

// GET /videos/:id/script — read the script and its scenes
export const videoScriptGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos/:id/script",
  async handler({ params, invoker, ctx }) {
    const vid = videoIdFromPath(params.id);
    if (!vid.ok) return vid.response;
    const res = await invoker.call("application", "production.query.script", { id: vid.id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ScriptDtoSchema, res.data as z.input<typeof ScriptDtoSchema>, "ScriptDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Script retrieved", out.data);
  },
};
