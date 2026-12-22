// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime path id validation and response helper
import { pathId, toHttpResponse } from "@vf/runtime";

// Validated video id from the route path, or a 400 response to return as is
export function videoIdFromPath(raw: string | undefined):
  | { ok: true; id: string }
  | { ok: false; response: ReturnType<typeof toHttpResponse> } {
  const id = pathId(raw);
  if (!id) return { ok: false, response: toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid video id", null) };
  return { ok: true, id };
}
