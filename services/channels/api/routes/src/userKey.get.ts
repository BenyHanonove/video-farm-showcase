// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { KeyStatusDtoSchema } from "@vf/channels/domain/user/user.schema";

// GET /me/openrouter-key — get the remaining budget of the caller's own key, never the key
export const getUserKeyGetRoute: RouteDefinition = {
  method: "GET",
  path: "/me/openrouter-key",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.keyStatus", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(KeyStatusDtoSchema, res.data as z.input<typeof KeyStatusDtoSchema>, "KeyStatusDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "OpenRouter key status retrieved", out.data);
  },
};
