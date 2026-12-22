// Shared invoker port, EventBridge publisher, JSON parser, and response helpers
import { ok, parseJsonValue, publishEvent, type Invoker, type JsonValue, type RequestContext } from "@vf/shared";

// Internal constants and types
import { MAX_FAILURE_MESSAGE_LENGTH } from "@vf/production/application/consts/production.consts";
import type { BuildInput } from "@vf/production/application/types/production.types";

// Pick a readable message from the stringified Catch error ({ Error, Cause }), Cause JSON, or plain text
export function sanitizeFailureMessage(raw?: string): string {
  if (!raw || raw.trim().length === 0) return "Build workflow failed";
  let text = raw;
  const parsed = tryParse(raw);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const cause = typeof parsed.Cause === "string" ? parsed.Cause : undefined;
    const causeJson = cause !== undefined ? tryParse(cause) : undefined;
    const fromCause =
      causeJson && typeof causeJson === "object" && !Array.isArray(causeJson) && typeof causeJson.errorMessage === "string"
        ? causeJson.errorMessage
        : cause;
    if (fromCause && fromCause.trim().length > 0) text = fromCause;
    else if (typeof parsed.errorMessage === "string" && parsed.errorMessage.trim().length > 0) text = parsed.errorMessage;
    else if (typeof parsed.Error === "string" && parsed.Error.trim().length > 0) text = parsed.Error;
    else text = "Build workflow failed";
  }
  const withoutStack = text.replace(/\r?\n\s*at\s+[\s\S]*$/m, "").trim();
  const message = withoutStack.length > 0 ? withoutStack : "Build workflow failed";
  return message.slice(0, MAX_FAILURE_MESSAGE_LENGTH);
}

function tryParse(raw: string): JsonValue | undefined {
  try {
    return parseJsonValue(raw);
  } catch {
    return undefined;
  }
}

// Catch-all failure step: record failure and publish video.failed
export async function stepMarkFailed(
  invoker: Invoker,
  input: BuildInput & { step?: string; message?: string },
  ctx: RequestContext,
) {
  const step = input.step ?? "unknown";
  const message = sanitizeFailureMessage(input.message);
  const res = await invoker.call("infrastructure", "videoRepo.markFailed", {
    channelId: input.channelId,
    id: input.videoId,
    step,
    message,
    ...(input.attempt !== undefined ? { attempt: input.attempt } : {}),
  }, ctx);
  // A Conflict means a newer attempt owns the video; this old execution has nothing left to fail
  if (!res.ok && res.error.type === "Conflict") return ok({ failed: false });
  if (!res.ok) return res;

  await publishEvent(
    invoker,
    "video.failed",
    { channelId: input.channelId, videoId: input.videoId, step, message },
    ctx,
  );
  return ok({ failed: true });
}
