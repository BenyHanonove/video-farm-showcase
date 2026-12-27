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
  markRunning(jobId: string): Promise<{ claimed: true; attempts?: number } | { claimed: false; status?: string }>;
  releaseJob?(jobId: string): Promise<void>;
  renewLease?(jobId: string): Promise<boolean>;
  getJobStatus?(jobId: string): Promise<string>;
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
  idleMs?: number;
  now?: () => number;
}

const TERMINAL_TASK_TOKEN_ERRORS = new Set([
  "TaskDoesNotExist",
  "TaskTimedOut",
  "InvalidToken",
]);

const VISIBILITY_TIMEOUT_SECONDS = 900;
const MAX_RENDER_ATTEMPTS = 3;
// How long the machine stays on with an empty queue
export const IDLE_EXIT_MS = 15 * 60_000;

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

// Process a single SQS render job with job lease renewal, bounded attempts, and retried completion
export async function processRenderMessage(
  deps: WorkerDeps,
  msg: RenderQueueMessage,
  opts?: { signal?: AbortSignal; leaseIntervalMs?: number; baseDelayMs?: number; maxDelayMs?: number },
): Promise<void> {
  // Claim outside the render try so transient claim errors leave the message untouched
  const claim = await deps.markRunning(msg.jobId);
  if (!claim.claimed) {
    if (claim.status === "done" || claim.status === "failed" || claim.status === "missing") {
      try {
        await deps.deleteMessage(msg.receiptHandle);
      } catch (err) {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "deleteDuplicate" });
      }
      return;
    }
    logger.warn("Render job already claimed by another worker; skipping without deleting", {
      jobId: msg.jobId,
      status: claim.status,
    });
    return;
  }

  if ((claim.attempts ?? 1) > MAX_RENDER_ATTEMPTS) {
    const reason = "exceeded max attempts";
    try {
      await deps.markFailed(msg.jobId, reason);
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "markFailed" });
    }
    try {
      await deps.sendTaskFailure(msg.taskToken, reason);
    } catch (err) {
      if (!isTerminalTaskTokenError(err as Error | JsonValue | object | undefined)) {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "sendTaskFailure" });
      }
    }
    try {
      await deps.deleteMessage(msg.receiptHandle);
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "deleteMessage" });
    }
    return;
  }

  const leaseAbort = new AbortController();
  const effectiveSignal = opts?.signal
    ? AbortSignal.any([opts.signal, leaseAbort.signal])
    : leaseAbort.signal;

  const timer = setInterval(() => {
    if (deps.renewLease) {
      deps
        .renewLease(msg.jobId)
        .then((ok) => {
          if (!ok && !leaseAbort.signal.aborted) {
            logger.warn("Lost render job lease; aborting render", { jobId: msg.jobId });
            leaseAbort.abort(new Error("Lease lost"));
          }
        })
        .catch((err: Error | JsonValue | undefined) =>
          logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "renewLease" }),
        );
    }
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
  }, opts?.leaseIntervalMs ?? 60_000);

  const retryBase = opts?.baseDelayMs ?? 1_000;
  const retryMax = opts?.maxDelayMs ?? 30_000;

  try {
    const outputKey = await deps.renderJob(msg, effectiveSignal);
    await withRetry(() => deps.markDone(msg.jobId, outputKey), {
      maxAttempts: 3,
      baseDelayMs: Math.min(500, retryBase),
      maxDelayMs: Math.min(2_000, retryMax),
      attemptTimeoutMs: 15_000,
      isRetryable: () => true,
    });
    try {
      await withRetry(() => deps.sendTaskSuccess(msg.taskToken, outputKey), {
        maxAttempts: 6,
        baseDelayMs: retryBase,
        maxDelayMs: retryMax,
        attemptTimeoutMs: 15_000,
        isRetryable: (err) =>
          isTransientAwsError(err) && !isTerminalTaskTokenError(err as Error | JsonValue | object | undefined),
      });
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
    if (leaseAbort.signal.aborted) {
      return;
    }
    if (error instanceof Error && error.name === "SupersededRenderJobError") {
      try {
        await deps.markFailed(msg.jobId, "superseded");
      } catch (err) {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "markSuperseded" });
      }
      try {
        await deps.deleteMessage(msg.receiptHandle);
      } catch (err) {
        logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "deleteSuperseded" });
      }
      return;
    }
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
      await withRetry(() => deps.sendTaskFailure(msg.taskToken, message), {
        maxAttempts: 6,
        baseDelayMs: retryBase,
        maxDelayMs: retryMax,
        attemptTimeoutMs: 15_000,
        isRetryable: (err) =>
          isTransientAwsError(err) && !isTerminalTaskTokenError(err as Error | JsonValue | object | undefined),
      });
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

// Long-poll SQS until no message arrives for idleMs (15 minutes), then exit so the machine shuts down
export async function runWorkerLoop(
  deps: WorkerDeps,
  receiveMessage: () => Promise<RenderQueueMessage | RawQueueMessage | null>,
  opts?: WorkerLoopOptions,
): Promise<void> {
  const idleMs = opts?.idleMs ?? IDLE_EXIT_MS;
  const now = opts?.now ?? Date.now;
  // When the loop started or last finished a message
  let idleSince = now();
  while (!deps.isSpotInterrupted() && !opts?.signal?.aborted) {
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
      if (now() - idleSince >= idleMs) break;
      continue;
    }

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
        idleSince = now();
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
    idleSince = now();
  }
}
