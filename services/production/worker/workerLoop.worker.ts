// External schema validation library
import { z } from "zod";

// Shared structured logger, JSON parser, and retry primitives
import { isTransientAwsError, withRetry } from "@vf/runtime";
import { logger, parseJsonValue, type JsonValue } from "@vf/shared";

export interface RenderQueueMessage {
  receiptHandle: string;
  jobId: string;
  manifestKey: string;
  taskToken: string;
}

export interface RawQueueMessage {
  body: string;
  receiptHandle: string;
  messageId?: string;
}

export type ParseRenderMessageResult =
  | RenderQueueMessage
  | { invalid: true; reason: string };

export interface WorkerDeps {
  markRunning(jobId: string): Promise<{ claimed: boolean }>;
  releaseJob?(jobId: string): Promise<void>;
  renderJob(msg: RenderQueueMessage, signal?: AbortSignal): Promise<string>;
  markDone(jobId: string, outputKey: string): Promise<void>;
  markFailed(jobId: string, message: string): Promise<void>;
  sendTaskSuccess(taskToken: string, outputKey: string): Promise<void>;
  sendTaskFailure(taskToken: string, message: string): Promise<void>;
  sendHeartbeat(taskToken: string): Promise<void>;
  changeMessageVisibility(receiptHandle: string, seconds: number): Promise<void>;
  deleteMessage(receiptHandle: string): Promise<void>;
  requeueMessage(receiptHandle: string): Promise<void>;
  isSpotInterrupted(): boolean;
}

export interface WorkerLoopOptions {
  signal?: AbortSignal;
  baseDelayMs?: number;
  maxDelayMs?: number;
  attemptTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const TERMINAL_TASK_TOKEN_ERRORS = new Set([
  "TaskDoesNotExist",
  "TaskTimedOut",
  "InvalidToken",
]);

const VISIBILITY_TIMEOUT_SECONDS = 900;

export const RenderQueueMessageSchema = z.object({
  jobId: z.string().trim().regex(/^[0-9A-Z]{26}$/, "missing or invalid jobId"),
  manifestKey: z.string().trim().min(1, "missing or invalid manifestKey").max(200, "manifestKey too long"),
  taskToken: z.string().trim().min(1, "missing or invalid taskToken").max(4096, "taskToken too long"),
  receiptHandle: z.string().optional(),
});

export function isTerminalTaskTokenError(err: Error | JsonValue | object | undefined): boolean {
  if (typeof err !== "object" || err === null) return false;
  const name = "name" in err ? err.name : undefined;
  return typeof name === "string" && TERMINAL_TASK_TOKEN_ERRORS.has(name);
}

// Parse and validate an SQS render message body before processing
export function parseRenderMessage(body: string): ParseRenderMessageResult {
  let raw: JsonValue;
  try {
    raw = parseJsonValue(body);
  } catch {
    return { invalid: true, reason: "malformed JSON" };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { invalid: true, reason: "message body must be a JSON object" };
  }
  const result = RenderQueueMessageSchema.safeParse(raw);
  if (!result.success) {
    return { invalid: true, reason: result.error.issues[0]?.message ?? "invalid render message" };
  }
  return {
    receiptHandle: result.data.receiptHandle ?? "",
    jobId: result.data.jobId,
    manifestKey: result.data.manifestKey,
    taskToken: result.data.taskToken,
  };
}

// Process a single SQS render job with 60s heartbeat and spot-interruption requeue
export async function processRenderMessage(
  deps: WorkerDeps,
  msg: RenderQueueMessage,
  opts?: { signal?: AbortSignal },
): Promise<void> {
  const timer = setInterval(() => {
    deps
      .sendHeartbeat(msg.taskToken)
      .catch((err: Error | JsonValue | undefined) =>
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "sendHeartbeat" }),
      );
    deps
      .changeMessageVisibility(msg.receiptHandle, VISIBILITY_TIMEOUT_SECONDS)
      .catch((err: Error | JsonValue | undefined) =>
        logger.error(err instanceof Error ? err : new Error(String(err)), {
          jobId: msg.jobId,
          stage: "changeMessageVisibility",
        }),
      );
  }, 60_000);

  try {
    const claim = await deps.markRunning(msg.jobId);
    if (!claim.claimed) {
      logger.warn("Render job already claimed by another worker; skipping without deleting", {
        jobId: msg.jobId,
      });
      return;
    }
    const outputKey = await deps.renderJob(msg, opts?.signal);
    await deps.markDone(msg.jobId, outputKey);
    try {
      await deps.sendTaskSuccess(msg.taskToken, outputKey);
    } catch (err) {
      if (isTerminalTaskTokenError(err as Error | JsonValue | object | undefined)) {
        logger.warn("sendTaskSuccess returned terminal task token error; treating as ok", {
          jobId: msg.jobId,
          errorName: (err as Error).name,
        });
      } else {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "sendTaskSuccess" });
        return;
      }
    }
    try {
      await deps.deleteMessage(msg.receiptHandle);
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "deleteMessage" });
    }
  } catch (error) {
    // Release claim and requeue immediately on 2-minute spot interruption notice or shutdown abort
    if (deps.isSpotInterrupted() || opts?.signal?.aborted) {
      if (deps.releaseJob) {
        try {
          await deps.releaseJob(msg.jobId);
        } catch (err) {
          logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "releaseJob" });
        }
      }
      try {
        await deps.requeueMessage(msg.receiptHandle);
      } catch (err) {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "requeueMessage" });
      }
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(error instanceof Error ? error : new Error(String(error)), { jobId: msg.jobId });
    try {
      await deps.markFailed(msg.jobId, message);
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "markFailed" });
    }
    try {
      await deps.sendTaskFailure(msg.taskToken, message);
    } catch (err) {
      if (isTerminalTaskTokenError(err as Error | JsonValue | object | undefined)) {
        logger.warn("sendTaskFailure returned terminal task token error; treating as ok", {
          jobId: msg.jobId,
          errorName: (err as Error).name,
        });
      } else {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "sendTaskFailure" });
      }
    }
    try {
      await deps.deleteMessage(msg.receiptHandle);
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "deleteMessage" });
    }
  } finally {
    clearInterval(timer);
  }
}

// Long-poll SQS until 2 consecutive empty polls occur, then exit to self-terminate
export async function runWorkerLoop(
  deps: WorkerDeps,
  receiveMessage: () => Promise<RenderQueueMessage | RawQueueMessage | null>,
  opts?: WorkerLoopOptions,
): Promise<void> {
  let emptyPolls = 0;
  while (emptyPolls < 2 && !deps.isSpotInterrupted() && !opts?.signal?.aborted) {
    let msg: RenderQueueMessage | RawQueueMessage | null;
    try {
      msg = await withRetry(
        () => receiveMessage(),
        {
          maxAttempts: Number.MAX_SAFE_INTEGER,
          baseDelayMs: opts?.baseDelayMs ?? 1_000,
          maxDelayMs: opts?.maxDelayMs ?? 30_000,
          attemptTimeoutMs: opts?.attemptTimeoutMs ?? 30_000,
          isRetryable: (err) =>
            isTransientAwsError(err) && !deps.isSpotInterrupted() && !opts?.signal?.aborted,
          sleep: opts?.sleep,
          random: opts?.random,
        },
      );
    } catch (err) {
      if (deps.isSpotInterrupted() || opts?.signal?.aborted) break;
      logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "receiveMessage" });
      throw err;
    }

    if (!msg) {
      emptyPolls += 1;
      continue;
    }
    emptyPolls = 0;

    if ("body" in msg) {
      const parsed = parseRenderMessage(msg.body);
      if ("invalid" in parsed) {
        logger.error(new Error(`Invalid render queue message: ${parsed.reason}`), {
          messageId: msg.messageId,
          reason: parsed.reason,
        });
        try {
          await deps.deleteMessage(msg.receiptHandle);
        } catch (err) {
          logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "deleteInvalidMessage", messageId: msg.messageId });
        }
        continue;
      }
      await processRenderMessage(
        deps,
        { ...parsed, receiptHandle: msg.receiptHandle },
        { signal: opts?.signal },
      );
    } else {
      await processRenderMessage(deps, msg, { signal: opts?.signal });
    }
  }
}
