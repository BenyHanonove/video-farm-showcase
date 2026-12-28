// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import {
  ChatMessageDtoSchema,
  ChatMessageRecordSchema,
  ChatRequestSchema,
  ChatTurnLockSchema,
  defineDynamoTable,
  LastEditorSchema,
  TimestampSchema,
  UlidSchema,
  VisualsSchema,
} from "@vf/shared";

// Allowed Video lifecycle statuses
export const VideoStatusSchema = z.enum([
  "queued",
  "preparing",
  "awaiting_script_approval",
  "rendering",
  "archiving",
  "awaiting_approval",
  "approved",
  "published",
  "changes_requested",
  "rejected",
  "failed",
]);

// Allowed resumable workflow steps for retries
export const ResumableStepSchema = z.enum([
  "research",
  "script",
  "planScenes",
  "assets",
  "finalize",
  "manifest",
  "render",
]);

// Allowed change request scopes
export const ChangeScopeSchema = z.enum(["metadata", "thumbnail", "rebuild"]);

// Cost entry schema recorded per pipeline step/model invocation
export const CostEntrySchema = z
  .object({
    step: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
    usd: z.number().finite().nonnegative(),
    units: z.number().finite().nonnegative(),
    key: z.string().optional(),
    estimated: z.boolean().optional(),
  })
  .strict();

// Build step state schema
export const StepStateSchema = z
  .object({
    status: z.enum(["running", "done", "failed"]),
    startedAt: z.number().int().nonnegative(),
    finishedAt: z.number().int().nonnegative().optional(),
    attempts: z.number().int().nonnegative(),
    costUsd: z.number().finite().nonnegative(),
  })
  .strict();

// Video package metadata schema
export const VideoPackageSchema = z
  .object({
    title: z.string(),
    description: z.string(),
    tags: z.array(z.string()),
    thumbKey: z.string(),
    thumbText: z.string(),
    // Owner's note the current picture was drawn from in the chat
    thumbNote: z.string().optional(),
    videoKey: z.string().optional(),
  })
  .strict();

// Public Video package schema with optional presigned URLs
export const VideoPackageDtoSchema = VideoPackageSchema.extend({
  videoUrl: z.string().optional(),
  thumbUrl: z.string().optional(),
}).strict();

// Drive archive reference schema
export const DriveArchiveSchema = z
  .object({
    fileId: z.string(),
    folderId: z.string(),
    webViewLink: z.string(),
  })
  .strict();

// Storage-only state of a Drive archive: finished files with the S3 ETag they were copied from, and the open upload session
export const DriveUploadSchema = z
  .object({
    folderId: z.string().min(1),
    files: z.record(z.string(), z.object({ id: z.string().min(1), etag: z.string().min(1) }).strict()),
    session: z.object({ name: z.string().min(1), etag: z.string().min(1), uri: z.string().min(1) }).strict().optional(),
  })
  .strict();

// Review comment schema
export const ReviewCommentSchema = z
  .object({
    at: z.number().int().nonnegative(),
    text: z.string(),
    scope: z.string(),
  })
  .strict();

// Failure metadata schema
export const VideoFailureSchema = z
  .object({
    step: z.string(),
    message: z.string(),
  })
  .strict();

// Inbound request DTO schemas (strict to reject unexpected fields)
export const RetryVideoRequestSchema = z
  .object({
    resumeFrom: ResumableStepSchema.optional(),
  })
  .strict();

export const ChangesRequestSchema = z
  .object({
    text: z.string().trim().min(1, "Change request text is required").max(2000),
    scope: ChangeScopeSchema,
    timestamp: TimestampSchema,
  })
  .strict();

export const ApproveRejectVideoRequestSchema = z
  .object({
    timestamp: TimestampSchema,
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const MarkPublishedRequestSchema = z
  .object({
    youtubeVideoId: z.string().trim().regex(/^[A-Za-z0-9_-]{11}$/, "youtubeVideoId must be an 11 character YouTube id"),
    timestamp: TimestampSchema,
  })
  .strict();

// One scene of an edited script: `no` names the saved scene it changes, a new scene has none; absent fields stay as saved
export const SceneEditSchema = z
  .object({
    no: z.number().int().positive().optional(),
    speech: z.string().trim().min(1, "Narration is required").max(2000),
    picture: z.string().trim().min(1).max(4000).optional(),
    overlayText: z.string().trim().max(500).optional(),
    pause: z.boolean().optional(),
  })
  .strict();

// The whole scene list in order; a saved scene that is missing from it is deleted
export const SaveScriptRequestSchema = z
  .object({
    scenes: z.array(SceneEditSchema).min(1, "A script needs at least one scene").max(120),
    timestamp: TimestampSchema,
  })
  .strict();

export const ApproveScriptRequestSchema = z.object({ timestamp: TimestampSchema }).strict();

export const RewriteScriptRequestSchema = z
  .object({
    comment: z.string().trim().min(1, "A comment is required").max(2000),
    timestamp: TimestampSchema,
  })
  .strict();

// The timestamp of the video the owner saw when confirming a paid rerender
export const RerenderVideoRequestSchema = z.object({ timestamp: TimestampSchema }).strict();

// A chat message says what it is about
export const VideoChatTargetSchema = z.enum(["script", "thumbnail", "video"]);
export const VideoChatRequestSchema = ChatRequestSchema.extend({ target: VideoChatTargetSchema }).strict();

// Outbound result of applying or undoing a chat proposal; `pending` while a new thumbnail is drawn in a job
export const VideoChatChangeDtoSchema = z.object({ message: ChatMessageDtoSchema, pending: z.boolean() }).strict();

// Outbound script; `picture` is the editable text inside `visualPrompt` and is absent on older builds
export const ScriptDtoSchema = z
  .object({
    videoId: UlidSchema,
    status: VideoStatusSchema,
    timestamp: TimestampSchema,
    editable: z.boolean(),
    chapters: z.array(z.object({ title: z.string() }).strict()),
    scenes: z.array(
      z
        .object({
          no: z.number().int().positive(),
          chapter: z.number().int().positive().optional(),
          speech: z.string(),
          overlayText: z.string(),
          visual: z.enum(["image", "video"]),
          picture: z.string().optional(),
          visualPrompt: z.string(),
          pause: z.boolean(),
          estSeconds: z.number().finite().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();

// Outbound reply to a script approval or rewrite (the build runs in the workflow)
export const BuildStartedDtoSchema = z.object({ started: z.literal(true) }).strict();

// Outbound public Video DTO schema (strict; strips owner, lastEditor, executionArn, and raw costs map)
export const VideoDtoSchema = z
  .object({
    id: UlidSchema,
    channelId: UlidSchema,
    pitchId: UlidSchema,
    status: VideoStatusSchema,
    attempt: z.number().int().positive().optional(),
    visuals: VisualsSchema.optional(),
    steps: z.record(z.string(), StepStateSchema),
    scriptKey: z.string().optional(),
    scenesKey: z.string().optional(),
    manifestKey: z.string().optional(),
    sceneCount: z.number().int().nonnegative().optional(),
    durationSec: z.number().finite().nonnegative().optional(),
    costEntries: z.array(CostEntrySchema),
    totalCostUsd: z.number().finite().nonnegative(),
    package: VideoPackageDtoSchema.optional(),
    drive: DriveArchiveSchema.optional(),
    reviewComments: z.array(ReviewCommentSchema),
    youtubeVideoId: z.string().optional(),
    failure: VideoFailureSchema.optional(),
    needsRender: z.boolean().optional(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
  })
  .strict();

// Outbound reply to an archive request (the upload itself runs in a job)
export const ArchiveAcceptedDtoSchema = z.object({ accepted: z.literal(true) }).strict();

// Full DynamoDB Video record schema (including storage-only fields)
export const VideoRecordSchema = z
  .object({
    owner: z.string().min(1),
    channelId: z.string().min(1),
    id: z.string().min(1),
    pitchId: z.string().min(1),
    status: VideoStatusSchema,
    executionArn: z.string().optional(),
    attempt: z.number().int().positive().optional(),
    visuals: VisualsSchema.optional(),
    steps: z.record(z.string(), StepStateSchema).default({}),
    scriptKey: z.string().optional(),
    scenesKey: z.string().optional(),
    manifestKey: z.string().optional(),
    sceneCount: z.number().int().nonnegative().optional(),
    durationSec: z.number().finite().nonnegative().optional(),
    costs: z.record(z.string(), CostEntrySchema).default({}),
    package: VideoPackageSchema.optional(),
    drive: DriveArchiveSchema.optional(),
    driveUpload: DriveUploadSchema.optional(),
    // Script revision that may use paid assets: the owner approved it, or its build needed no approval
    approvedRevision: z.number().int().nonnegative().optional(),
    // The script changed after the last render
    needsRender: z.boolean().optional(),
    // Script revision of the last rerender: its builds keep the existing package
    rerenderRevision: z.number().int().nonnegative().optional(),
    // Build attempt of the last rerender
    rerenderAttempt: z.number().int().positive().optional(),
    // Lock of the chat thumbnail being drawn, kept until the video is back in review
    thumbRun: ChatTurnLockSchema.optional(),
    // Pictures replaced from the chat, newest last, for undo
    thumbHistory: z.array(z.object({ thumbKey: z.string(), thumbNote: z.string().optional() }).strict()).optional(),
    chatTurn: ChatTurnLockSchema.optional(),
    // Epoch milliseconds until which one archive run owns the upload
    driveLeaseUntil: z.number().int().positive().optional(),
    reviewComments: z.array(ReviewCommentSchema).default([]),
    youtubeVideoId: z.string().optional(),
    failure: VideoFailureSchema.optional(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
    lastEditor: LastEditorSchema,
  })
  .strict();

// Declarative DynamoDB table schema for videos
export const VideoTableSchema = defineDynamoTable({
  logicalName: "Video",
  hashKey: "channelId",
  rangeKey: "id",
  recordSchema: VideoRecordSchema,
  gsis: [{ name: "byId", hashKey: "id" }],
  buildKey: (key: { channelId: string; id: string }) => ({
    channelId: key.channelId,
    id: key.id,
  }),
});

// Allowed RenderJob lifecycle statuses
export const RenderJobStatusSchema = z.enum(["queued", "running", "done", "failed"]);

// Outbound public RenderJob DTO schema
export const RenderJobDtoSchema = z
  .object({
    id: UlidSchema,
    videoId: UlidSchema,
    channelId: UlidSchema,
    status: RenderJobStatusSchema,
    attempts: z.number().int().nonnegative(),
    manifestKey: z.string().min(1),
    outputKey: z.string().min(1),
    enqueuedAt: TimestampSchema,
    startedAt: TimestampSchema.optional(),
    finishedAt: TimestampSchema.optional(),
    error: z.string().optional(),
  })
  .strict();

// Full DynamoDB RenderJob record schema
export const RenderJobRecordSchema = z
  .object({
    id: z.string().min(1),
    videoId: z.string().min(1),
    channelId: z.string().min(1),
    status: RenderJobStatusSchema,
    attempts: z.number().int().nonnegative(),
    manifestKey: z.string().min(1),
    outputKey: z.string().min(1),
    enqueuedAt: TimestampSchema,
    startedAt: TimestampSchema.optional(),
    finishedAt: TimestampSchema.optional(),
    error: z.string().optional(),
    // Build attempt that enqueued this render job (prevents rendering superseded builds)
    attempt: z.number().int().positive().optional(),
    // Epoch seconds TTL value
    expiresAt: z.number().int().positive().optional(),
  })
  .strict();

// Declarative DynamoDB table schema for render jobs
export const RenderJobTableSchema = defineDynamoTable({
  logicalName: "RenderJob",
  hashKey: "id",
  ttlAttribute: "expiresAt",
  recordSchema: RenderJobRecordSchema,
  buildKey: (key: { id: string }) => ({ id: key.id }),
});

// Chat thread of one video, one row per message (ULID ids sort by time)
export const VideoChatRecordSchema = ChatMessageRecordSchema.extend({
  videoId: UlidSchema,
  id: UlidSchema,
}).strict();

export const VideoChatTableSchema = defineDynamoTable({
  logicalName: "VideoChat",
  hashKey: "videoId",
  rangeKey: "id",
  recordSchema: VideoChatRecordSchema,
  buildKey: (key: { videoId: string; id: string }) => ({
    videoId: key.videoId,
    id: key.id,
  }),
});

export type RetryVideoRequest = z.infer<typeof RetryVideoRequestSchema>;
export type ChangesRequest = z.infer<typeof ChangesRequestSchema>;
export type ApproveRejectVideoRequest = z.infer<typeof ApproveRejectVideoRequestSchema>;
export type MarkPublishedRequest = z.infer<typeof MarkPublishedRequestSchema>;
export type VideoChatTarget = z.infer<typeof VideoChatTargetSchema>;
export type VideoChatRequest = z.infer<typeof VideoChatRequestSchema>;
export type VideoChatChangeDto = z.infer<typeof VideoChatChangeDtoSchema>;
export type SceneEdit = z.infer<typeof SceneEditSchema>;
export type SaveScriptRequest = z.infer<typeof SaveScriptRequestSchema>;
export type ScriptDto = z.infer<typeof ScriptDtoSchema>;
export type DriveArchiveContract = z.infer<typeof DriveArchiveSchema>;
export type DriveUpload = z.infer<typeof DriveUploadSchema>;
export type VideoDtoContract = z.infer<typeof VideoDtoSchema>;
export type VideoRecordContract = z.infer<typeof VideoRecordSchema>;
export type RenderJobDtoContract = z.infer<typeof RenderJobDtoSchema>;
export type RenderJobRecordContract = z.infer<typeof RenderJobRecordSchema>;
export type VideoChatRecordContract = z.infer<typeof VideoChatRecordSchema>;
