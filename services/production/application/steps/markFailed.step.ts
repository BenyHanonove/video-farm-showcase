// Shared invoker port, EventBridge publisher, JSON parser, and response helpers
import { ok, parseJsonValue, publishEvent, type Invoker, type RequestContext } from "@vf/shared";

// Internal constants and types
import { MAX_FAILURE_MESSAGE_LENGTH } from "@vf/production/application/consts/production.consts";
import type { BuildInput } from "@vf/production/application/types/production.types";

// Extract only errorMessage from JSON Cause if possible, strip stack frames, and truncate
function sanitizeFailureMessage(raw?: string): string {
  if (!raw || raw.trim().length === 0) return "Build workflow failed";
  let text = raw;
  try {
    const parsed = parseJsonValue(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      text =
        typeof parsed.errorMessage === "string" && parsed.errorMessage.trim().length > 0
          ? parsed.errorMessage
          : "Build workflow failed";
    }
  } catch {
    // Non-JSON message; continue to strip stack frames and truncate
  }
  const withoutStack = text.replace(/\r?\n\s*at\s+[\s\S]*$/m, "").trim();
  const message = withoutStack.length > 0 ? withoutStack : "Build workflow failed";
  return message.slice(0, MAX_FAILURE_MESSAGE_LENGTH);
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
