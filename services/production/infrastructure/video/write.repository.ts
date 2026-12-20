// Shared response helpers and metadata types
import { err, ok, type LastEditor, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read/write clients and write model
import {
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime";

// Domain video types, DTO projection, and table schema
import { toVideoDto, type VideoDto, type VideoRecord, type VideoStatus } from "@vf/production/domain/video.domain";
import { VideoTableSchema, type VideoRecordContract } from "@vf/production/domain/production.contract";
import {
  findVideoRecord,
  getVideoRecordByKey,
  type VideoScanClient,
} from "@vf/production/infrastructure/video/read.repository";

// Conditionally create a queued Video record (id = pitchId) for idempotent EventBridge consumption
export async function createQueuedVideo(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { channelId: string; pitchId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ created: boolean; attempt?: number }>> {
  const now = Date.now();
  const record: VideoRecordContract = {
    owner: ctx.ownerId,
    channelId: input.channelId,
    id: input.pitchId,
    pitchId: input.pitchId,
    status: "queued",
    attempt: 1,
    steps: {},
    costEntries: [],
    reviewComments: [],
    createdAt: now,
    timestamp: now,
    lastEditor: "workflow",
  };
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const putRes = await model.put(record, {
    conditionExpression: "attribute_not_exists(id)",
  });
  if (putRes.ok) {
    return ok({ created: true, attempt: 1 });
  }
  if (putRes.error.type !== "Conflict") {
    return putRes;
  }

  // Existing item: only restart if failed, and increment attempt so we never reuse an old execution name
  const existingRes = await getVideoRecordByKey(readClient, tableName, input.channelId, input.pitchId);
  if (!existingRes.ok) return existingRes;
  const existing = existingRes.data;
  if (!existing || existing.status !== "failed") {
    return ok({ created: false });
  }

  const nextAttempt = (existing.attempt ?? 1) + 1;
  const updRes = await model.update(
    { channelId: input.channelId, id: input.pitchId },
    {
      ConditionExpression: "#st = :failed AND #ts = :prevTs",
      UpdateExpression:
        "SET #st = :queued, attempt = :attempt, createdAt = :now, #ts = :now, lastEditor = :ed REMOVE executionArn, failure",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":failed": "failed",
        ":prevTs": existing.timestamp,
        ":queued": "queued",
        ":attempt": nextAttempt,
        ":now": now,
        ":ed": "workflow" satisfies LastEditor,
      },
    },
  );
  if (updRes.ok) {
    return ok({ created: true, attempt: nextAttempt });
  }
  if (updRes.error.type === "Conflict") {
    return ok({ created: false });
  }
  return updRes;
}

export async function setExecutionArn(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; executionArn: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      UpdateExpression: "SET executionArn = :arn, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":arn": input.executionArn, ":now": Date.now() },
    },
  );
  if (!res.ok) return res;
  return ok({ ok: true });
}

export async function updateVideoStatus(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; status: VideoStatus },
): Promise<LayerResponse<{ ok: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      UpdateExpression: "SET #st = :st, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": input.status,
        ":now": Date.now(),
        ":ed": "workflow" satisfies LastEditor,
      },
    },
  );
  if (!res.ok) return res;
  return ok({ ok: true });
}

export async function setQueuedForRetry(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; executionArn: string; attempt?: number },
): Promise<LayerResponse<{ ok: boolean }>> {
  const attemptSet = input.attempt !== undefined ? ", attempt = :attempt" : "";
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      UpdateExpression: `SET #st = :st, executionArn = :arn, #ts = :now, lastEditor = :ed${attemptSet} REMOVE failure`,
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "queued",
        ":arn": input.executionArn,
        ":now": Date.now(),
        ":ed": "api" satisfies LastEditor,
        ...(input.attempt !== undefined ? { ":attempt": input.attempt } : {}),
      },
    },
  );
  if (!res.ok) return res;
  return ok({ ok: true });
}

// Transition queued -> failed conditional on status still being queued (start rollback / reconciler)
export async function markQueuedFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; reason: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      ConditionExpression: "#st = :queued",
      UpdateExpression: "SET #st = :failed, failure = :fail, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":queued": "queued",
        ":failed": "failed",
        ":fail": { step: "start", message: input.reason },
        ":now": Date.now(),
        ":ed": "workflow" satisfies LastEditor,
      },
    },
  );
  if (res.ok) return ok({ failed: true });
  if (res.error.type === "Conflict") return ok({ failed: false });
  return res;
}

export async function markVideoFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; step: string; message: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      UpdateExpression: "SET #st = :st, failure = :fail, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "failed",
        ":fail": { step: input.step, message: input.message },
        ":now": Date.now(),
        ":ed": "workflow" satisfies LastEditor,
      },
    },
  );
  if (!res.ok) return res;
  return ok({ failed: true });
}

// Approve an awaiting_approval video with OCC check
export async function approveVideo(
  writeClient: DynamoWriteClient,
  readClient: VideoScanClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const found = await findVideoRecord(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (existing.status !== "awaiting_approval") {
    return err("Conflict", `Video must be awaiting_approval to approve (status is "${existing.status}")`);
  }
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression: "SET #st = :st, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: { ":st": "approved", ":now": now, ":ed": "api" satisfies LastEditor },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Video update did not return updated item");
  return ok(toVideoDto(res.data as VideoRecord));
}

// Append a review comment and move to changes_requested with OCC check
export async function addReviewComment(
  writeClient: DynamoWriteClient,
  readClient: VideoScanClient,
  tableName: string,
  input: { id: string; text: string; scope: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const found = await findVideoRecord(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression:
        "SET #st = :st, reviewComments = list_append(if_not_exists(reviewComments, :empty), :c), #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "changes_requested",
        ":empty": [],
        ":c": [{ at: now, text: input.text, scope: input.scope }],
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Video update did not return updated item");
  return ok(toVideoDto(res.data as VideoRecord));
}

// Reject a video (terminal) with OCC check
export async function rejectVideo(
  writeClient: DynamoWriteClient,
  readClient: VideoScanClient,
  tableName: string,
  input: { id: string; timestamp: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const found = await findVideoRecord(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression: "SET #st = :st, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: { ":st": "rejected", ":now": now, ":ed": "api" satisfies LastEditor },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Video update did not return updated item");
  return ok(toVideoDto(res.data as VideoRecord));
}

// Mark an approved video as published with its YouTube video ID
export async function markVideoPublished(
  writeClient: DynamoWriteClient,
  readClient: VideoScanClient,
  tableName: string,
  input: { id: string; youtubeVideoId: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const found = await findVideoRecord(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (existing.status !== "approved") {
    return err("Conflict", `Video must be approved to mark published (status is "${existing.status}")`);
  }
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression: "SET #st = :st, youtubeVideoId = :yt, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "published",
        ":yt": input.youtubeVideoId,
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Video update did not return updated item");
  return ok(toVideoDto(res.data as VideoRecord));
}
