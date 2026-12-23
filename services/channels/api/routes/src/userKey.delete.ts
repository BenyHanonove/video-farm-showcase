// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contract
import { KeyDeletedDtoSchema } from "@vf/channels/domain/user/user.schema";

// DELETE /me/openrouter-key — remove the caller's own key
export const deleteUserKeyRoute: RouteDefinition = {
  method: "DELETE",
  path: "/me/openrouter-key",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.command.deleteKey", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(KeyDeletedDtoSchema, res.data as z.input<typeof KeyDeletedDtoSchema>, "KeyDeletedDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "OpenRouter key deleted", out.data);
  },
};
