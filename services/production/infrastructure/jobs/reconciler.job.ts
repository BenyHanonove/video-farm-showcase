// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";

// Shared config loader, JSON types, and structured logger
import { loadConfig, logger, type JsonObject } from "@vf/shared";

// Domain video record type
import type { VideoRecord } from "@vf/production/domain/video.domain";

// Repository helper for conditional queued -> failed transition
import { markQueuedFailed } from "@vf/production/infrastructure/video/write.repository";

export const DEFAULT_STRANDED_MS = 10 * 60 * 1000;

export interface StrandedVideoRef {
  channelId: string;
  id: string;
  status: string;
  executionArn?: string;
  createdAt: number;
}

export interface ReconcilerDeps {
  listQueuedWithoutExecution(): Promise<StrandedVideoRef[]>;
  markQueuedFailed(input: { channelId: string; id: string; reason: string }): Promise<void>;
}

// Find queued videos with no executionArn older than olderThanMs and mark them failed
export async function reconcileStrandedVideos(
  deps: ReconcilerDeps,
  nowMs: number,
  olderThanMs: number = DEFAULT_STRANDED_MS,
): Promise<{ failed: string[] }> {
  const candidates = await deps.listQueuedWithoutExecution();
  const failed: string[] = [];

  for (const video of candidates) {
    if (video.status !== "queued") continue;
    if (video.executionArn) continue;
    if (nowMs - video.createdAt <= olderThanMs) continue;

    await deps.markQueuedFailed({
      channelId: video.channelId,
      id: video.id,
      reason: "Video remained queued without an executionArn past reconcile threshold",
    });
    failed.push(video.id);
  }

  return { failed };
}

let cachedDeps: ReconcilerDeps | undefined;

function getDefaultDeps(): ReconcilerDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    AWS_REGION: { required: false, default: "eu-west-1" },
    VIDEO_TABLE_NAME: { required: true },
  });
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }));

  cachedDeps = {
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
        for (const r of (res.Items ?? []) as VideoRecord[]) {
          items.push({
            channelId: r.channelId,
            id: r.id,
            status: r.status,
            executionArn: r.executionArn,
            createdAt: r.createdAt,
          });
        }
        lastKey = res.LastEvaluatedKey as JsonObject | undefined;
      } while (lastKey);
      return items;
    },
    async markQueuedFailed(input) {
      await markQueuedFailed(doc, config.VIDEO_TABLE_NAME, input);
    },
  };
  return cachedDeps;
}

// Scheduled Lambda handler invoked by EventBridge every 10 minutes
export async function handler(): Promise<{ failed: string[] }> {
  const deps = getDefaultDeps();
  const result = await reconcileStrandedVideos(deps, Date.now(), DEFAULT_STRANDED_MS);
  if (result.failed.length > 0) {
    logger.warn("Reconciled stranded queued videos", { failed: result.failed, count: result.failed.length });
  }
  return result;
}
