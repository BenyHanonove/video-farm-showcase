// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Account DTO contracts
import { KeySavedDtoSchema, SaveKeyRequestSchema } from "@vf/account/domain/user/user.schema";

// PUT /me/openrouter-key — store or replace the caller's own key
export const saveUserKeyPutRoute: RouteDefinition = {
  method: "PUT",
  path: "/me/openrouter-key",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(SaveKeyRequestSchema, parsed.data, "SaveKeyRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "account.command.saveKey", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(KeySavedDtoSchema, res.data as z.input<typeof KeySavedDtoSchema>, "KeySavedDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "OpenRouter key saved", out.data);
  },
};
