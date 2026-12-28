// Shared response helpers and metadata types
import { err, logger, ok, type JsonValue, type LastEditor, type LayerResponse, type RequestContext, type Visuals } from "@vf/shared";

// Runtime CQRS read/write clients and write model
import {
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime";

// Domain video types, DTO projection, keys, and table schema
import { executionArnOf } from "@vf/production/domain/keys.domain";
import { ARCHIVABLE_STATUSES, toVideoDto, transitionSources, type VideoDto, type VideoRecord, type VideoStatus } from "@vf/production/domain/video.domain";
import { THUMB_RUN_MS } from "@vf/production/domain/videoChat.domain";
import { VideoTableSchema, type DriveArchiveContract, type DriveUpload, type VideoRecordContract } from "@vf/production/domain/production.contract";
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
  input: { channelId: string; pitchId: string; visuals?: Visuals },
  ctx: RequestContext,
): Promise<LayerResponse<{ created: boolean; attempt?: number; visuals?: Visuals }>> {
  const now = Date.now();
  const record: VideoRecordContract = {
    owner: ctx.ownerId,
    channelId: input.channelId,
    id: input.pitchId,
    pitchId: input.pitchId,
    status: "queued",
    attempt: 1,
    visuals: input.visuals ?? "images",
    steps: {},
    costs: {},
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
    return ok({ created: true, attempt: 1, visuals: record.visuals });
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
  // Starting over would pay again, so a video with recorded spend is only continued by retry
  if (Object.keys(existing.costs ?? {}).length > 0) {
    logger.warn("Failed video has paid work; use retry instead of approving the pitch again", { videoId: input.pitchId });
    return ok({ created: false });
  }

  const nextAttempt = (existing.attempt ?? 1) + 1;
  const visuals = input.visuals ?? existing.visuals ?? "images";
  const updRes = await model.update(
    { channelId: input.channelId, id: input.pitchId },
    {
      ConditionExpression: "#st = :failed AND #ts = :prevTs",
      UpdateExpression:
        "SET #st = :queued, attempt = :attempt, visuals = :visuals, createdAt = :now, #ts = :now, lastEditor = :ed REMOVE executionArn, failure",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":failed": "failed",
        ":prevTs": existing.timestamp,
        ":queued": "queued",
        ":attempt": nextAttempt,
        ":visuals": visuals,
        ":now": now,
        ":ed": "workflow" satisfies LastEditor,
      },
    },
  );
  if (updRes.ok) {
    return ok({ created: true, attempt: nextAttempt, visuals });
  }
  if (updRes.error.type === "Conflict") {
    return ok({ created: false });
  }
  return updRes;
}

export async function setExecutionArn(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; executionArn: string; attempt?: number },
): Promise<LayerResponse<{ ok: boolean }>> {
  const fenced = input.attempt !== undefined;
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      ...(fenced ? { ConditionExpression: "attempt = :att" } : {}),
      UpdateExpression: "SET executionArn = :arn, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":arn": input.executionArn, ":now": Date.now(), ...(fenced ? { ":att": input.attempt } : {}) },
    },
  );
  if (!res.ok) return res;
  return ok({ ok: true });
}

// Fields and options of one fenced Video transition
interface TransitionInput {
  to: VideoStatus;
  from?: readonly VideoStatus[];
  expectedTimestamp?: number;
  expectedAttempt?: number;
  condition?: string;
  lastEditor: LastEditor;
  set?: readonly string[];
  remove?: readonly string[];
  names?: Record<string, string>;
  values?: Record<string, JsonValue>;
}

// Single conditional write behind every status change: fenced by current status, optionally timestamp and attempt
export async function transitionVideo(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
  input: TransitionInput,
): Promise<LayerResponse<VideoRecordContract>> {
  const from = input.from ?? transitionSources(input.to);
  const fromNames = from.map((_, i) => `:f${i}`);
  const values: Record<string, JsonValue> = { ":to": input.to, ":now": Date.now(), ":ed": input.lastEditor, ...(input.values ?? {}) };
  from.forEach((status, i) => {
    values[`:f${i}`] = status;
  });
  let condition = `attribute_exists(id) AND #st IN (${fromNames.join(",")})`;
  if (input.expectedTimestamp !== undefined) {
    condition += " AND #ts = :ets";
    values[":ets"] = input.expectedTimestamp;
  }
  if (input.expectedAttempt !== undefined) {
    condition += " AND attempt = :att";
    values[":att"] = input.expectedAttempt;
  }
  if (input.condition) condition += ` AND ${input.condition}`;
  const sets = ["#st = :to", "#ts = :now", "lastEditor = :ed", ...(input.set ?? [])];
  const removeExpr = input.remove && input.remove.length > 0 ? ` REMOVE ${input.remove.join(", ")}` : "";
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(key, {
    ConditionExpression: condition,
    UpdateExpression: `SET ${sets.join(", ")}${removeExpr}`,
    ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp", ...(input.names ?? {}) },
    ExpressionAttributeValues: values,
    ReturnValues: "ALL_NEW",
  });
  if (!res.ok) {
    return res.error.type === "Conflict" ? err("Conflict", "Video is not in the expected state") : res;
  }
  if (res.data === null) return err("Upstream", "Video update did not return updated item");
  return ok(res.data);
}

// Move a video to a new status, fenced by the allowed sources and optionally by the build attempt
export async function updateVideoStatus(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; status: VideoStatus; from?: readonly VideoStatus[]; expectedAttempt?: number },
): Promise<LayerResponse<{ ok: boolean }>> {
  // A video whose chat thumbnail is being drawn is reopened only by that run
  const reopens = input.status === "awaiting_approval" && input.from?.includes("changes_requested");
  const res = await transitionVideo(writeClient, tableName, { channelId: input.channelId, id: input.id }, {
    to: input.status,
    ...(reopens ? { condition: "attribute_not_exists(thumbRun)" } : {}),
    ...(input.from ? { from: input.from } : {}),
    ...(input.expectedAttempt !== undefined ? { expectedAttempt: input.expectedAttempt } : {}),
    lastEditor: "workflow",
  });
  if (!res.ok) return res;
  return ok({ ok: true });
}

// Hand a failed, change-requested or script-approved video to a new attempt before its execution starts, fenced by the previous attempt.
// A resumed run skips LoadContext, so "preparing" is set here; the ARN is known in advance, so the reconciler can check it.
export async function setPreparingForRetry(
  writeClient: DynamoWriteClient,
  tableName: string,
  stateMachineArn: string,
  input: { channelId: string; id: string; attempt: number; expectedAttempt: number; expectedTimestamp?: number; approvedRevision?: number; rerender?: boolean; beforeAssets?: boolean },
): Promise<LayerResponse<{ ok: boolean }>> {
  const res = await transitionVideo(writeClient, tableName, { channelId: input.channelId, id: input.id }, {
    to: "preparing",
    from: input.rerender ? ["awaiting_approval"] : ["failed", "changes_requested", "awaiting_script_approval"],
    expectedAttempt: input.expectedAttempt,
    ...(input.expectedTimestamp !== undefined ? { expectedTimestamp: input.expectedTimestamp } : {}),
    lastEditor: "api",
    set: ["executionArn = :arn", "attempt = :attempt", ...(input.approvedRevision !== undefined ? ["approvedRevision = :rev"] : []), ...(input.rerender ? ["rerenderRevision = :rev", "rerenderAttempt = :attempt"] : [])],
    // A build that may write a new script also needs a new package
    remove: ["failure", ...(input.beforeAssets ? ["rerenderRevision"] : [])],
    values: {
      ":arn": executionArnOf(stateMachineArn, input.id, input.attempt),
      ":attempt": input.attempt,
      ...(input.approvedRevision !== undefined ? { ":rev": input.approvedRevision } : {}),
    },
  });
  if (!res.ok) return res;
  return ok({ ok: true });
}

// Record that a build which needs no approval may use paid assets for its script revision
export async function approveScriptRevision(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; revision: number; expectedAttempt?: number },
): Promise<LayerResponse<{ ok: boolean }>> {
  const fenced = input.expectedAttempt !== undefined;
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update({ channelId: input.channelId, id: input.id }, {
    ConditionExpression: fenced ? "attempt = :att" : "attribute_exists(id)",
    UpdateExpression: "SET approvedRevision = :rev",
    ExpressionAttributeValues: { ":rev": input.revision, ...(fenced ? { ":att": input.expectedAttempt } : {}) },
  });
  return res.ok ? ok({ ok: true }) : res;
}

// Transition queued -> failed conditional on status still being queued (start rollback / reconciler)
export async function markQueuedFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; reason: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  const res = await transitionVideo(writeClient, tableName, { channelId: input.channelId, id: input.id }, {
    to: "failed",
    from: ["queued"],
    lastEditor: "workflow",
    set: ["failure = :fail"],
    values: { ":fail": { step: "start", message: input.reason } },
  });
  if (res.ok) return ok({ failed: true });
  if (res.error.type === "Conflict") return ok({ failed: false });
  return res;
}

// Steps of a rerender that leave the old render and its manifest as they were
const STEPS_BEFORE_RENDER: readonly string[] = ["assets", "finalize"];

// Mark an active video failed; fenced by the attempt that failed so an old execution cannot fail a rebuilt video
export async function markVideoFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; step: string; message: string; attempt?: number },
): Promise<LayerResponse<{ failed: boolean }>> {
  const key = { channelId: input.channelId, id: input.id };
  const failure = {
    lastEditor: "workflow" as const,
    set: ["failure = :fail"],
    values: { ":fail": { step: input.step, message: input.message } },
  };
  // A rerender that never reached its render goes back to review: the old video is intact and the change can be undone
  if (input.attempt !== undefined && STEPS_BEFORE_RENDER.includes(input.step)) {
    const back = await transitionVideo(writeClient, tableName, key, {
      ...failure,
      to: "awaiting_approval",
      from: ["preparing"],
      expectedAttempt: input.attempt,
      condition: "rerenderAttempt = :att",
    });
    if (back.ok || back.error.type !== "Conflict") return back.ok ? ok({ failed: true }) : back;
  }
  const res = await transitionVideo(writeClient, tableName, key, {
    ...failure,
    to: "failed",
    from: ["queued", "preparing", "rendering", "archiving", "changes_requested"],
    ...(input.attempt !== undefined ? { expectedAttempt: input.attempt } : {}),
  });
  if (!res.ok) return res;
  return ok({ failed: true });
}

// Look up the caller's video and require a positive timestamp for optimistic concurrency
async function loadFenced(
  readClient: VideoScanClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoRecordContract>> {
  if (!Number.isSafeInteger(input.timestamp) || input.timestamp <= 0) {
    return err("Validation", "timestamp is required");
  }
  const found = await findVideoRecord(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  if (!found.data) return err("NotFound", `Video "${input.id}" not found`);
  return ok(found.data);
}

// Approve an awaiting_approval video with OCC check
export async function approveVideo(
  writeClient: DynamoWriteClient,
  readClient: VideoScanClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const found = await loadFenced(readClient, tableName, input, ctx);
  if (!found.ok) return found;
  const res = await transitionVideo(writeClient, tableName, { channelId: found.data.channelId, id: found.data.id }, {
    to: "approved",
    from: ["awaiting_approval"],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
  });
  if (!res.ok) return res;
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
  const found = await loadFenced(readClient, tableName, input, ctx);
  if (!found.ok) return found;
  // Such a change ends in awaiting_approval, where an unrendered video must never get
  if (input.scope !== "rebuild" && !found.data.package?.videoKey) return err("Conflict", "Video has no rendered file yet");
  // Two paid jobs must not work on one package; an abandoned run is dropped instead
  const expired = Date.now() - THUMB_RUN_MS;
  const run = found.data.thumbRun;
  if (run && run.startedAt >= expired) return err("Conflict", "A new thumbnail is still being drawn");
  const res = await transitionVideo(writeClient, tableName, { channelId: found.data.channelId, id: found.data.id }, {
    to: "changes_requested",
    // A script that waits for approval has no metadata or thumbnail yet
    from: ["awaiting_approval", "changes_requested", ...(input.scope === "rebuild" ? (["awaiting_script_approval"] as const) : [])],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
    condition: "(attribute_not_exists(thumbRun) OR thumbRun.startedAt < :expired)",
    set: ["reviewComments = list_append(if_not_exists(reviewComments, :empty), :c)"],
    remove: ["thumbRun"],
    values: { ":expired": expired, ":empty": [], ":c": [{ at: Date.now(), text: input.text, scope: input.scope }] },
  });
  if (!res.ok) return res;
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
  const found = await loadFenced(readClient, tableName, input, ctx);
  if (!found.ok) return found;
  const res = await transitionVideo(writeClient, tableName, { channelId: found.data.channelId, id: found.data.id }, {
    to: "rejected",
    from: ["awaiting_approval", "changes_requested", "awaiting_script_approval"],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
  });
  if (!res.ok) return res;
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
  const found = await loadFenced(readClient, tableName, input, ctx);
  if (!found.ok) return found;
  const res = await transitionVideo(writeClient, tableName, { channelId: found.data.channelId, id: found.data.id }, {
    to: "published",
    from: ["approved"],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
    set: ["youtubeVideoId = :yt"],
    values: { ":yt": input.youtubeVideoId },
  });
  if (!res.ok) return res;
  return ok(toVideoDto(res.data as VideoRecord));
}

// Change the YouTube texts of a video in review
export async function updateVideoPackage(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; timestamp: number; title?: string; description?: string; tags?: string[] },
): Promise<LayerResponse<{ timestamp: number }>> {
  const changes = (["title", "description", "tags"] as const).flatMap((name) => {
    const value = input[name];
    return value === undefined ? [] : [{ name, value }];
  });
  const res = await transitionVideo(writeClient, tableName, { channelId: input.channelId, id: input.id }, {
    to: "awaiting_approval",
    from: ["awaiting_approval"],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
    set: changes.map(({ name }) => `#pkg.#${name} = :${name}`),
    names: { "#pkg": "package", ...Object.fromEntries(changes.map(({ name }) => [`#${name}`, name])) },
    values: Object.fromEntries(changes.map(({ name, value }) => [`:${name}`, value])),
  });
  return res.ok ? ok({ timestamp: res.data.timestamp }) : res;
}

// Keep a video busy while a job draws its new thumbnail; the lock lets exactly one job do it
export async function startThumbnail(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; timestamp: number; runId: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  const res = await transitionVideo(writeClient, tableName, { channelId: input.channelId, id: input.id }, {
    to: "changes_requested",
    from: ["awaiting_approval"],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
    set: ["thumbRun = :run"],
    values: { ":run": { id: input.runId, startedAt: Date.now() } },
  });
  return res.ok ? ok({ ok: true }) : res;
}

// Claim a thumbnail run before paying; Conflict for a repeated, late or outdated job
export async function claimThumbnail(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; runId: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  const now = Date.now();
  const res = await new DynamoWriteModel(writeClient, tableName, VideoTableSchema).update({ channelId: input.channelId, id: input.id }, {
    ConditionExpression: "#st = :busy AND thumbRun.id = :run AND attribute_not_exists(thumbRun.claimed) AND thumbRun.startedAt >= :expired",
    UpdateExpression: "SET thumbRun.claimed = :true, thumbRun.startedAt = :now",
    ExpressionAttributeNames: { "#st": "status" },
    ExpressionAttributeValues: { ":run": input.runId, ":busy": "changes_requested", ":true": true, ":now": now, ":expired": now - THUMB_RUN_MS },
  });
  return res.ok ? ok({ ok: true }) : res;
}

// Put a video back in review and drop its thumbnail lock in one write
async function releaseThumbnail(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
  condition: string,
  values: Record<string, JsonValue>,
): Promise<LayerResponse<{ ok: boolean }>> {
  const res = await transitionVideo(writeClient, tableName, key, {
    to: "awaiting_approval",
    from: ["changes_requested"],
    lastEditor: "workflow",
    condition,
    remove: ["thumbRun"],
    values,
  });
  return res.ok ? ok({ ok: true }) : res;
}

// End a thumbnail run, but never a newer one
export async function finishThumbnail(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; runId: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  return releaseThumbnail(writeClient, tableName, { channelId: input.channelId, id: input.id }, "thumbRun.id = :run", { ":run": input.runId });
}

// End a thumbnail run whose job cannot still be working; Conflict while it can
export async function releaseAbandonedThumbnail(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  return releaseThumbnail(writeClient, tableName, key, "thumbRun.startedAt < :expired", { ":expired": Date.now() - THUMB_RUN_MS });
}

// Put back the picture the last chat thumbnail replaced
export async function restoreThumbnail(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { channelId: string; id: string; timestamp: number },
): Promise<LayerResponse<{ timestamp: number }>> {
  const found = await getVideoRecordByKey(readClient, tableName, input.channelId, input.id);
  if (!found.ok) return found;
  const history = found.data?.thumbHistory ?? [];
  const last = history.at(-1);
  if (!last || found.data?.timestamp !== input.timestamp) return err("Conflict", "The previous thumbnail is not available");
  const res = await transitionVideo(writeClient, tableName, { channelId: input.channelId, id: input.id }, {
    to: "awaiting_approval",
    from: ["awaiting_approval"],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
    set: ["#pkg.thumbKey = :key", ...(last.thumbNote ? ["#pkg.thumbNote = :note"] : [])],
    remove: [`thumbHistory[${history.length - 1}]`, ...(last.thumbNote ? [] : ["#pkg.thumbNote"])],
    names: { "#pkg": "package" },
    values: { ":key": last.thumbKey, ...(last.thumbNote ? { ":note": last.thumbNote } : {}) },
  });
  return res.ok ? ok({ timestamp: res.data.timestamp }) : res;
}

// Record the verified rendered file on the package (only when a package exists)
export async function setPackageVideo(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; videoKey: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      ConditionExpression: "attribute_exists(#pkg)",
      UpdateExpression: "SET #pkg.videoKey = :vk REMOVE needsRender",
      ExpressionAttributeNames: { "#pkg": "package" },
      ExpressionAttributeValues: { ":vk": input.videoKey },
    },
  );
  if (!res.ok) return res.error.type === "Conflict" ? err("Conflict", "Video has no package yet") : res;
  return ok({ ok: true });
}

// Drive archive writes leave timestamp alone: an open review must stay valid while files are copied

// Claim the archive of a finished video until `until`; Conflict when another run holds it or the video is being rebuilt
export async function acquireDriveLease(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
  input: { now: number; until: number },
): Promise<LayerResponse<VideoRecordContract>> {
  const statuses = ARCHIVABLE_STATUSES.map((status, i) => [`:s${i}`, status] as const);
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update(key, {
    ConditionExpression: `#st IN (${statuses.map(([name]) => name).join(",")}) AND (attribute_not_exists(driveLeaseUntil) OR driveLeaseUntil <= :now)`,
    UpdateExpression: "SET driveLeaseUntil = :until",
    ExpressionAttributeNames: { "#st": "status" },
    ExpressionAttributeValues: { ...Object.fromEntries(statuses), ":now": input.now, ":until": input.until },
    ReturnValues: "ALL_NEW",
  });
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Video update did not return updated item");
  return ok(res.data);
}

// Save the upload state, and the link once the video itself has arrived; only the lease holder may write
export async function saveDriveUpload(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
  input: { lease: number; progress: DriveUpload; link?: DriveArchiveContract },
): Promise<LayerResponse<{ ok: boolean }>> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  const res = await model.update({ channelId: key.channelId, id: key.id }, {
    ConditionExpression: "driveLeaseUntil = :mine",
    UpdateExpression: `SET driveUpload = :upload${input.link ? ", drive = :drive" : ""}`,
    ExpressionAttributeValues: { ":mine": input.lease, ":upload": input.progress, ...(input.link ? { ":drive": input.link } : {}) },
  });
  if (!res.ok) return res.error.type === "Conflict" ? err("Conflict", "Another archive run took over") : res;
  return ok({ ok: true });
}

// Give the archive back; a lease that already passed to another run is left alone
export async function releaseDriveLease(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
  lease: number,
): Promise<void> {
  const model = new DynamoWriteModel(writeClient, tableName, VideoTableSchema);
  await model.update(key, {
    ConditionExpression: "driveLeaseUntil = :mine",
    UpdateExpression: "REMOVE driveLeaseUntil",
    ExpressionAttributeValues: { ":mine": lease },
  });
}
