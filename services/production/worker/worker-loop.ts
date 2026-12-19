// Shared structured logger
import { logger } from "@vf/shared";

export interface RenderQueueMessage {
  receiptHandle: string;
  jobId: string;
  manifestKey: string;
  taskToken: string;
}

export interface WorkerDeps {
  markRunning(jobId: string): Promise<void>;
  renderJob(msg: RenderQueueMessage): Promise<string>;
  markDone(jobId: string, outputKey: string): Promise<void>;
  markFailed(jobId: string, message: string): Promise<void>;
  sendTaskSuccess(taskToken: string, outputKey: string): Promise<void>;
  sendTaskFailure(taskToken: string, message: string): Promise<void>;
  sendHeartbeat(taskToken: string): Promise<void>;
  deleteMessage(receiptHandle: string): Promise<void>;
  requeueMessage(receiptHandle: string): Promise<void>;
  isSpotInterrupted(): boolean;
}

// Process a single SQS render job with 60s heartbeat and spot-interruption requeue
export async function processRenderMessage(
  deps: WorkerDeps,
  msg: RenderQueueMessage,
): Promise<void> {
  const timer = setInterval(() => {
    deps.sendHeartbeat(msg.taskToken).catch((err: unknown) => logger.error(err, { jobId: msg.jobId }));
  }, 60_000);

  try {
    await deps.markRunning(msg.jobId);
    const outputKey = await deps.renderJob(msg);
    await deps.markDone(msg.jobId, outputKey);
    await deps.sendTaskSuccess(msg.taskToken, outputKey);
    await deps.deleteMessage(msg.receiptHandle);
  } catch (error) {
    // Requeue immediately on 2-minute spot interruption notice
    if (deps.isSpotInterrupted()) {
      await deps.requeueMessage(msg.receiptHandle);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(error, { jobId: msg.jobId });
    await deps.markFailed(msg.jobId, message);
    await deps.sendTaskFailure(msg.taskToken, message);
    await deps.deleteMessage(msg.receiptHandle);
  } finally {
    clearInterval(timer);
  }
}

// Long-poll SQS until 2 consecutive empty polls occur, then exit to self-terminate
export async function runWorkerLoop(
  deps: WorkerDeps,
  receiveMessage: () => Promise<RenderQueueMessage | null>,
): Promise<void> {
  let emptyPolls = 0;
  while (emptyPolls < 2 && !deps.isSpotInterrupted()) {
    const msg = await receiveMessage();
    if (!msg) {
      emptyPolls += 1;
      continue;
    }
    emptyPolls = 0;
    await processRenderMessage(deps, msg);
  }
}
