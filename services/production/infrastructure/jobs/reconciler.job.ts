// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { DescribeExecutionCommand, ExecutionDoesNotExist, SFNClient } from "@aws-sdk/client-sfn";

// Shared config loader, JSON types, and structured logger
import { loadConfig, logger, type JsonObject } from "@vf/shared";

// Domain video record type
import type { VideoRecord } from "@vf/production/domain/video.domain";

// How long a chat thumbnail run may work
import { THUMB_RUN_MS } from "@vf/production/domain/videoChat.domain";

// Repository helpers for conditional transitions
import { markQueuedFailed, markVideoFailed } from "@vf/production/infrastructure/video/write.repository";
import { expireThumbnail } from "@vf/production/infrastructure/videoChat/write.repository";

export const DEFAULT_STRANDED_MS = 10 * 60 * 1000;
// The workflow times out after 10 h, so an active video older than 11 h is stuck whatever its execution says
export const DEFAULT_ACTIVE_MS = 11 * 60 * 60 * 1000;
// Grace before a missing or finished execution counts as a failure (status writes may lag the workflow)
export const EXECUTION_GRACE_MS = 5 * 60 * 1000;

export type ExecutionState = "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMED_OUT" | "ABORTED" | "NOT_FOUND";

export interface StrandedVideoRef {
  channelId: string;
  id: string;
  status: string;
  executionArn?: string;
  createdAt: number;
  attempt?: number;
  timestamp?: number;
}

export interface ReconcilerDeps {
  listQueuedWithoutExecution(): Promise<StrandedVideoRef[]>;
  markQueuedFailed(input: { channelId: string; id: string; reason: string }): Promise<void>;
  listActive(): Promise<StrandedVideoRef[]>;
  describeExecution(arn: string): Promise<ExecutionState>;
  // Returns false when the video already moved on (Conflict)
  markFailed(input: { channelId: string; id: string; step: string; message: string; attempt?: number }): Promise<boolean>;
  // Videos whose chat thumbnail job cannot still be working
  listAbandonedThumbnails(nowMs: number): Promise<Array<{ channelId: string; id: string }>>;
  // Returns false when the video already moved on (Conflict)
  expireThumbnail(key: { channelId: string; id: string }): Promise<boolean>;
}

// Fail queued videos that never got an execution, and active videos whose execution is gone, finished or overdue;
// put videos whose chat thumbnail job died back in review
export async function reconcileStrandedVideos(
  deps: ReconcilerDeps,
  nowMs: number,
  thresholds: { queuedMs?: number; activeMs?: number } | number = {},
): Promise<{ failed: string[]; released: string[]; executionsChecked: number }> {
  const limits = typeof thresholds === "number" ? { queuedMs: thresholds } : thresholds;
  const queuedMs = limits.queuedMs ?? DEFAULT_STRANDED_MS;
  const activeMs = limits.activeMs ?? DEFAULT_ACTIVE_MS;
  const failed: string[] = [];
  let executionsChecked = 0;

  for (const video of await deps.listQueuedWithoutExecution()) {
    if (video.status !== "queued") continue;
    if (video.executionArn) continue;
    if (nowMs - video.createdAt <= queuedMs) continue;

    await deps.markQueuedFailed({
      channelId: video.channelId,
      id: video.id,
      reason: "Video remained queued without an executionArn past reconcile threshold",
    });
    failed.push(video.id);
  }

  for (const video of await deps.listActive()) {
    const ageMs = nowMs - (video.timestamp ?? video.createdAt);
    let message: string | undefined;
    if (ageMs > activeMs) {
      message = "Video stayed in an active state past the workflow timeout";
    } else if (ageMs > EXECUTION_GRACE_MS) {
      if (!video.executionArn) {
        message = "Active video has no execution";
      } else {
        executionsChecked += 1;
        const state = await deps.describeExecution(video.executionArn);
        if (state !== "RUNNING") message = `Workflow execution ended as ${state} without updating the video`;
      }
    }
    if (!message) continue;
    const marked = await deps.markFailed({
      channelId: video.channelId,
      id: video.id,
      step: "reconciler",
      message,
      ...(video.attempt !== undefined ? { attempt: video.attempt } : {}),
    });
    if (marked) failed.push(video.id);
  }

  const released: string[] = [];
  for (const { channelId, id } of await deps.listAbandonedThumbnails(nowMs)) {
    if (await deps.expireThumbnail({ channelId, id })) released.push(id);
  }

  return { failed, released, executionsChecked };
}

let cachedDeps: ReconcilerDeps | undefined;

function getDefaultDeps(): ReconcilerDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    AWS_REGION: { required: false, default: "eu-west-1" },
    VIDEO_TABLE_NAME: { required: true },
    VIDEO_CHAT_TABLE_NAME: { required: true },
  });
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }));

  const sfn = new SFNClient({ region: config.AWS_REGION });
  const toRef = (r: VideoRecord): StrandedVideoRef => ({
    channelId: r.channelId,
    id: r.id,
    status: r.status,
    executionArn: r.executionArn,
    createdAt: r.createdAt,
    attempt: r.attempt,
    timestamp: r.timestamp,
  });

  cachedDeps = {
    async listActive() {
      const items: StrandedVideoRef[] = [];
      let lastKey: JsonObject | undefined;
      do {
        const res = await doc.send(
          new ScanCommand({
            TableName: config.VIDEO_TABLE_NAME,
            // A queued video with an execution should already have moved on
            FilterExpression: "#st IN (:p, :r, :a) OR (#st = :q AND attribute_exists(executionArn))",
            ProjectionExpression: "channelId, id, #st, executionArn, attempt, createdAt, #ts",
            ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
            ExpressionAttributeValues: { ":p": "preparing", ":r": "rendering", ":a": "archiving", ":q": "queued" },
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          }),
        );
        for (const r of (res.Items ?? []) as VideoRecord[]) items.push(toRef(r));
        lastKey = res.LastEvaluatedKey as JsonObject | undefined;
      } while (lastKey);
      return items;
    },
    async describeExecution(arn) {
      try {
        const res = await sfn.send(new DescribeExecutionCommand({ executionArn: arn }));
        return (res.status ?? "NOT_FOUND") as ExecutionState;
      } catch (e) {
        if (e instanceof ExecutionDoesNotExist) return "NOT_FOUND";
        throw e;
      }
    },
    async markFailed(input) {
      const res = await markVideoFailed(doc, config.VIDEO_TABLE_NAME, input);
      if (res.ok) return true;
      if (res.error.type === "Conflict") return false;
      throw new Error(`${res.error.type}: ${res.error.message}`);
    },
    async listQueuedWithoutExecution() {
      const items: StrandedVideoRef[] = [];
      let lastKey: JsonObject | undefined;
      do {
        const res = await doc.send(
          new ScanCommand({
            TableName: config.VIDEO_TABLE_NAME,
            FilterExpression: "#st = :queued AND attribute_not_exists(executionArn)",
            ExpressionAttributeNames: { "#st": "status" },
            ExpressionAttributeValues: { ":queued": "queued" },
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          }),
        );
        for (const r of (res.Items ?? []) as VideoRecord[]) items.push(toRef(r));
        lastKey = res.LastEvaluatedKey as JsonObject | undefined;
      } while (lastKey);
      return items;
    },
    async markQueuedFailed(input) {
      await markQueuedFailed(doc, config.VIDEO_TABLE_NAME, input);
    },
    async listAbandonedThumbnails(nowMs) {
      const items: Array<{ channelId: string; id: string }> = [];
      let lastKey: JsonObject | undefined;
      do {
        const res = await doc.send(
          new ScanCommand({
            TableName: config.VIDEO_TABLE_NAME,
            FilterExpression: "#st = :busy AND thumbRun.startedAt < :expired",
            ProjectionExpression: "channelId, id",
            ExpressionAttributeNames: { "#st": "status" },
            ExpressionAttributeValues: { ":busy": "changes_requested", ":expired": nowMs - THUMB_RUN_MS },
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          }),
        );
        for (const r of (res.Items ?? []) as VideoRecord[]) items.push({ channelId: r.channelId, id: r.id });
        lastKey = res.LastEvaluatedKey as JsonObject | undefined;
      } while (lastKey);
      return items;
    },
    async expireThumbnail(key) {
      const res = await expireThumbnail(doc, config.VIDEO_TABLE_NAME, config.VIDEO_CHAT_TABLE_NAME, key);
      if (res.ok) return true;
      if (res.error.type === "Conflict") return false;
      throw new Error(`${res.error.type}: ${res.error.message}`);
    },
  };
  return cachedDeps;
}

// Scheduled Lambda handler invoked by EventBridge every 10 minutes
export async function handler(): Promise<{ failed: string[]; released: string[]; executionsChecked: number }> {
  const deps = getDefaultDeps();
  const result = await reconcileStrandedVideos(deps, Date.now());
  if (result.failed.length > 0) {
    logger.warn("Reconciled stranded videos", { failed: result.failed, count: result.failed.length });
  }
  if (result.released.length > 0) {
    logger.warn("Put videos with an abandoned thumbnail back in review", { released: result.released });
  }
  return result;
}
