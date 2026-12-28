// Node built-in crypto for deterministic render job IDs
import { createHash } from "node:crypto";

// External AWS SDK clients and Zod
import { GetCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";
import { z } from "zod";

// Shared helpers, provider factory, DynamoDB table schema helper, and prompt templates
import {
  ConfigError,
  DomainException,
  EnvKey,
  defineDynamoTable,
  err,
  ok,
  parseJsonValue,
  parseModelJson,
  requireStage,
  ResearchSchema,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type ModelStep,
  type ModelStepConfig,
  type PromptKey,
  type ProviderName,
  type RequestContext,
  type Research,
  type Stage,
  type Visuals,
} from "@vf/shared";
import { DynamoReadModel, DynamoWriteModel, resolvePrompt, resolveUserModel, type UserModelTables } from "@vf/runtime";
import {
  buildMetadataPrompt, buildThumbnailPrompt,
  buildResearchPrompt,
  createProviders,
  imageContentType,
  TRUNCATED_REPLY_MESSAGE,
  type ProviderBundle,
  type ProviderResult,
  type VideoProvider,
} from "@vf/providers";

// Domain video types and table schemas
import {
  DEFAULT_VIDEO_MAX_USD_CLIPS,
  parseVideoMaxUsd,
  sceneConcurrency,
  scriptRevision,
  usageUsd,
  type CostEntry,
  type ManifestSceneInput,
  type RawScene,
  type VideoPackage,
} from "@vf/production/domain/video.domain";
import { RenderJobTableSchema, VideoTableSchema } from "@vf/production/domain/production.contract";
import { executionArnOf, finalVideoKey, thumbKey as thumbObjectKey, workKey, type WorkFile } from "@vf/production/domain/keys.domain";
import { chapterPlan, chapterStamps, cutText, MAX_VIDEO_MINUTES, sameWords } from "@vf/production/domain/narration.domain";
import { PAUSE_SEC } from "@vf/production/domain/sound.domain";
import { sceneAssetKey } from "@vf/production/infrastructure/build/assetKeys.helper";
import { mp3DurationSec } from "@vf/production/infrastructure/build/mp3.helper";

// Lean cross-service read schemas (DynamoReadModel only — never written by production)
const ChannelReadTableSchema = defineDynamoTable({
  logicalName: "ChannelRead",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: z
    .object({
      status: z.string().optional(),
      bibleStatus: z.string().optional(),
      defaultArtStyleId: z.string().optional(),
      bible: z
        .object({
          tone: z.string().optional(),
          audience: z.string().optional(),
          bannedTopics: z.array(z.string()).optional(),
          titleRules: z.array(z.string()).optional(),
          thumbnailRules: z.array(z.string()).optional(),
          length: z.object({ minMinutes: z.number().optional(), maxMinutes: z.number().optional() }).passthrough().optional(),
          narrator: z.object({ voiceId: z.string().optional() }).passthrough().optional(),
          artStyle: z
            .object({
              basePrompt: z.string().optional(),
              negativePrompt: z.string().optional(),
            })
            .passthrough()
            .optional(),
          motifs: z.array(z.object({ promptSnippet: z.string().optional() }).passthrough()).optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough(),
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

const PitchReadTableSchema = defineDynamoTable({
  logicalName: "PitchRead",
  hashKey: "channelId",
  rangeKey: "id",
  recordSchema: z
    .object({
      title: z.string().optional(),
      status: z.string().optional(),
      brief: z.unknown().optional(),
      summary: z.string().optional(),
      productionPrompt: z.string().optional(),
      targetMinutes: z.number().optional(),
      maxSecondsPerImage: z.number().optional(),
      research: ResearchSchema.optional(),
      conceptThumbKey: z.string().optional(),
      thumbText: z.string().optional(),
      source: z.string().optional(),
    })
    .passthrough(),
  buildKey: (key: { channelId: string; id: string }) => ({ channelId: key.channelId, id: key.id }),
});

const ModelReadTableSchema = defineDynamoTable({
  logicalName: "ModelRead",
  hashKey: "channelId",
  rangeKey: "step",
  recordSchema: z
    .object({
      provider: z.enum(["openrouter", "mock"]),
      model: z.string(),
      params: z.record(z.string(), z.unknown()).optional(),
      fallbackModel: z.string().optional(),
    })
    .passthrough(),
  buildKey: (key: { channelId: string; step: string }) => ({ channelId: key.channelId, step: key.step }),
});

export interface BuildDeps {
  doc: DynamoDBDocumentClient;
  s3: S3Client;
  ssm: SSMClient;
  sfn: SFNClient;
  events: EventBridgeClient;
  stage: Stage;
  // User the run belongs to: selects the model and the provider key
  ownerId: string;
  userTables: UserModelTables;
  videoTable: string;
  channelTable: string;
  artStyleTable?: string;
  promptTable: string;
  modelTable: string;
  pitchTable: string;
  assetsBucket: string;
  busName: string;
  stateMachineArn: string;
  renderJobTable?: string;
  resolveKey: (provider: ProviderName) => Promise<string | undefined>;
  providersFactory?: typeof createProviders;
}

function isS3NotFound(error: Error | object | null | undefined): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

// Without s3:ListBucket a missing object answers 403, so 403 also reads as absent
function isS3Forbidden(error: Error | object | null | undefined): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "Forbidden" || e.name === "AccessDenied" || e.$metadata?.httpStatusCode === 403;
}

// Existence check that treats NotFound and Forbidden as absent and rethrows everything else
export async function s3ObjectExists(s3: S3Client, bucket: string, key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    const e = error as Error | object | null | undefined;
    if (isS3NotFound(e) || isS3Forbidden(e)) return false;
    throw error;
  }
}

export type StepConfig = ModelStepConfig;

// Parse and validate a step config JSON payload; mock fallback only outside live stage
export function parseStepConfig(
  raw: string | undefined,
  step: string,
  stage: Stage = requireStage(process.env[EnvKey.Stage]),
): StepConfig {
  if (raw === undefined || raw.trim() === "") {
    if (stage !== "live") {
      return { provider: "mock", model: "mock", params: {} };
    }
    throw new ConfigError(`Missing model step config for step "${step}" in live stage`, [step]);
  }

  let parsed: JsonValue;
  try {
    parsed = parseJsonValue(raw);
  } catch {
    throw new ConfigError(`Invalid JSON in model step config for step "${step}"`, [step]);
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ConfigError(`Model step config for step "${step}" must be a JSON object`, [step]);
  }

  const record = parsed;
  if (typeof record.model !== "string" || record.model.trim() === "") {
    throw new ConfigError(`Model step config for step "${step}" is missing required "model" field`, [step]);
  }

  const provider = record.provider;
  if (provider !== "openrouter" && provider !== "mock") {
    throw new ConfigError(`Model step config for step "${step}" has an unknown provider`, [step]);
  }
  if (provider === "mock" && stage === "live") {
    throw new ConfigError(`Mock provider is not allowed in live stage for step "${step}"`, [step]);
  }
  const result: StepConfig = {
    provider,
    model: record.model,
    params: (record.params as JsonObject | undefined) ?? {},
  };
  if (typeof record.fallbackModel === "string") {
    result.fallbackModel = record.fallbackModel;
  }
  return result;
}

// Resolve a model step (or the clip model) from upstream ModelSetting, then the user's selection, then the SSM default (cross-service read-only)
async function resolveStep(deps: BuildDeps, channelId: string, step: ModelStep | "video"): Promise<LayerResponse<ModelStepConfig>> {
  const modelRead = new DynamoReadModel(deps.doc, deps.modelTable, ModelReadTableSchema);
  const res = await modelRead.get({ channelId, step });
  if (!res.ok) return res;
  if (res.data) {
    const r = res.data;
    if (r.provider === "mock" && deps.stage === "live") {
      throw new ConfigError(`Mock provider is not allowed in live stage for step "${step}"`, [step]);
    }
    return ok({
      provider: r.provider,
      model: r.model,
      params: (r.params as JsonObject | undefined) ?? {},
      ...(typeof r.fallbackModel === "string" && r.fallbackModel.trim() !== ""
        ? { fallbackModel: r.fallbackModel }
        : {}),
    });
  }
  const selected = await resolveUserModel(deps.doc, deps.userTables, deps.ownerId, step);
  if (!selected.ok) return selected;
  if (selected.data) return ok(selected.data);
  // Clips are expensive, so there is no default video model
  if (step === "video") {
    return err("Validation", "No video model is selected. Select one with PUT /me/models, or approve the pitch with images");
  }
  const param = await deps.ssm.send(new GetParameterCommand({ Name: `/vf/${deps.stage}/defaults/${step}` }));
  return ok(parseStepConfig(param.Parameter?.Value, step, deps.stage));
}

// The run owner's own instructions for a prompt, read once per model call
export function instructionsFor(deps: BuildDeps, key: PromptKey): Promise<string | undefined> {
  return resolvePrompt({ client: deps.doc, table: deps.promptTable }, deps.ownerId, key);
}

// Resolve a step's model config and provider bundle; configuration problems become Upstream errors without leaking parameter names
export async function prepareStep(
  deps: BuildDeps,
  channelId: string,
  step: ModelStep | "video",
): Promise<LayerResponse<{ setting: ModelStepConfig; providers: ProviderBundle }>> {
  let setting: ModelStepConfig;
  try {
    const resolved = await resolveStep(deps, channelId, step);
    if (!resolved.ok) return resolved;
    setting = resolved.data;
  } catch (error) {
    if (error instanceof ConfigError) return err("Upstream", error.message);
    throw error;
  }
  try {
    const apiKey = setting.provider === "mock" ? undefined : await deps.resolveKey(setting.provider);
    const factory = deps.providersFactory ?? createProviders;
    return ok({ setting, providers: factory(setting.provider, apiKey) });
  } catch (error) {
    if (error instanceof ConfigError) return err("Upstream", "OpenRouter API key is not configured for this stage");
    throw error;
  }
}

// Idempotently upsert one cost entry under its own map key with a single atomic update (no read-modify-write)
export async function recordStepCost(
  deps: BuildDeps,
  input: {
    channelId: string;
    videoId: string;
    step: string;
    key: string;
    usd: number;
    estimated?: boolean;
    provider?: string;
    model?: string;
    units?: number;
    failed?: boolean;
    extraSet?: { expr: string; values: JsonObject };
  },
): Promise<void> {
  const entry: CostEntry = {
    step: input.step,
    provider: input.provider ?? "unknown",
    model: input.model ?? "unknown",
    usd: input.usd,
    units: input.units ?? 1,
    key: input.key,
    ...(input.estimated ? { estimated: true } : {}),
  };
  const now = Date.now();
  const extraExpr = input.extraSet ? `, ${input.extraSet.expr}` : "";
  const videoWrite = new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema);
  const updateRes = await videoWrite.update(
    { channelId: input.channelId, id: input.videoId },
    {
      UpdateExpression: `SET #costs.#k = :entry, #steps.#s = :state, #ts = :now${extraExpr}`,
      ExpressionAttributeNames: { "#costs": "costs", "#k": input.key, "#steps": "steps", "#s": input.step, "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":entry": entry,
        ":state": { status: input.failed ? "failed" : "done", startedAt: now, finishedAt: now, attempts: 1, costUsd: entry.usd },
        ":now": now,
        ...(input.extraSet?.values ?? {}),
      },
    },
  );
  if (!updateRes.ok) {
    throw new Error(updateRes.error.message);
  }
}

// Key for a new purchase: an entry of an earlier one, whose file expired or was replaced, must stay in the total
async function newCostKey(deps: BuildDeps, input: { channelId: string; videoId: string }, key: string): Promise<string> {
  const res = await deps.doc.send(
    new GetCommand({
      TableName: deps.videoTable,
      Key: { channelId: input.channelId, id: input.videoId },
      ProjectionExpression: "#c",
      ExpressionAttributeNames: { "#c": "costs" },
      ConsistentRead: true,
    }),
  );
  // Numbered, not timed: a repeated submit of the same purchase must get the same key
  const booked = Object.keys((res.Item?.costs ?? {}) as object).filter((name) => name.startsWith(key));
  return booked.includes(key) ? `${key}-${booked.length}` : key;
}

// A paid reply that cannot be used is still booked, under its own key so a retry does not overwrite it
export async function rejectReply(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  step: string,
  setting: ModelStepConfig,
  reply: ProviderResult<string>,
  failure: LayerResponse<never>,
): Promise<LayerResponse<never>> {
  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step,
    key: `${step}-failed-${Date.now()}`,
    failed: true,
    provider: setting.provider,
    model: setting.model,
    ...usageUsd(reply.usage, "chat"),
    units: (reply.usage.inputTokens ?? 0) + (reply.usage.outputTokens ?? 0),
  });
  return failure;
}

// Ask for a part once more after its first unusable reply of a build attempt; the second one fails the step
export async function askAgainOnce(
  deps: Pick<BuildDeps, "s3" | "assetsBucket">,
  input: { partKey: string; attempt?: number },
  failure: LayerResponse<never>,
): Promise<LayerResponse<{ pending: true }>> {
  const markerKey = input.partKey.replace(/\.json$/, "-unusable.json");
  const attempt = input.attempt ?? 1;
  const asked = (await s3ObjectExists(deps.s3, deps.assetsBucket, markerKey))
    ? await getJson<{ attempt: number }>(deps.s3, deps.assetsBucket, markerKey)
    : null;
  if (asked?.attempt === attempt) return failure;
  await putJson(deps.s3, deps.assetsBucket, markerKey, { attempt });
  return ok({ pending: true });
}

// Cap lookup cached for five minutes per stage
const CAP_TTL_MS = 300_000;
const capCache = new Map<string, { value: number; at: number }>();

// Test seam: forget cached caps
export function resetCostCapCache(): void {
  capCache.clear();
}

// Per-video spend cap from SSM (/vf/<stage>/limits/video-max-usd, or -clips); absent or invalid values use the default
async function readVideoCap(deps: BuildDeps, visuals: Visuals = "images"): Promise<number> {
  const clips = visuals !== "images";
  const name = `/vf/${deps.stage}/limits/video-max-usd${clips ? "-clips" : ""}`;
  const cached = capCache.get(name);
  if (cached && Date.now() - cached.at < CAP_TTL_MS) return cached.value;
  let raw: string | undefined;
  try {
    const res = await deps.ssm.send(new GetParameterCommand({ Name: name }));
    raw = res.Parameter?.Value;
  } catch (error) {
    if (!(error instanceof Error && error.name === "ParameterNotFound")) throw error;
  }
  const value = parseVideoMaxUsd(raw, clips ? DEFAULT_VIDEO_MAX_USD_CLIPS : undefined);
  capCache.set(name, { value, at: Date.now() });
  return value;
}

// Whether builds stop for the owner to approve the script (a missing parameter means they do not),
// and whether this video's current script revision is approved already
export async function readScriptApproval(
  deps: Pick<BuildDeps, "ssm" | "stage" | "doc" | "videoTable">,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ required: boolean; approved: boolean; revision: number }>> {
  const video = await new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema).get({ channelId: input.channelId, id: input.videoId });
  if (!video.ok) return video;
  const revision = scriptRevision(video.data?.reviewComments ?? []);
  const approved = video.data?.approvedRevision === revision;
  try {
    const res = await deps.ssm.send(new GetParameterCommand({ Name: `/vf/${deps.stage}/production/script-approval` }));
    return ok({ required: res.Parameter?.Value?.trim() === "on", approved, revision });
  } catch (error) {
    if (error instanceof Error && error.name === "ParameterNotFound") return ok({ required: false, approved, revision });
    throw error;
  }
}

// Refuse more provider spend once the video has reached its cap
export async function assertWithinCap(
  deps: BuildDeps,
  channelId: string,
  videoId: string,
  options: { finalizing?: boolean } = {},
): Promise<LayerResponse<{ totalUsd: number }>> {
  const res = await deps.doc.send(
    new GetCommand({
      TableName: deps.videoTable,
      Key: { channelId, id: videoId },
      ProjectionExpression: "#c, visuals",
      ExpressionAttributeNames: { "#c": "costs" },
    }),
  );
  const costs = (res.Item?.costs ?? {}) as Record<string, { usd?: number }>;
  const totalUsd = Object.values(costs).reduce((sum, e) => sum + (typeof e.usd === "number" ? e.usd : 0), 0);
  const visuals = res.Item?.visuals as Visuals | undefined;
  // Finalize adds little to a video whose clips are already paid for, so it is not refused there
  if (options.finalizing && (visuals === "clips" || visuals === "mixed")) return ok({ totalUsd });
  const cap = await readVideoCap(deps, visuals);
  if (totalUsd >= cap) {
    return err("Policy", `Video cost cap exceeded (${totalUsd} of ${cap} USD)`);
  }
  return ok({ totalUsd });
}

// Put a JSON object into S3
export async function putJson(s3: S3Client, bucket: string, key: string, data: JsonValue | object): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: JSON.stringify(data),
      ContentType: "application/json",
    }),
  );
}

// Read a JSON object from S3
export async function getJson<T>(s3: S3Client, bucket: string, key: string): Promise<T> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const text = await res.Body!.transformToString();
  return JSON.parse(text) as T;
}

// Reply parsed into a JSON object, or null
export function parseObject(raw: string): { [key: string]: JsonValue } | null {
  let parsed: JsonValue;
  try {
    parsed = parseModelJson(raw);
  } catch {
    return null;
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { [key: string]: JsonValue }) : null;
}

// A number a model may have written as a string; anything else is NaN
export function toNumber(value: JsonValue | undefined): number {
  return typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
}

// Start the build Step Functions execution with a deterministic name (${videoId}-${attempt})
// Every start and retry passes here, so a missing video model stops the video before any paid call
export async function startWorkflow(
  deps: BuildDeps,
  input: { channelId?: string; videoId?: string; attempt?: number; visuals?: Visuals } & JsonObject,
  attempt: number = input.attempt ?? 1,
): Promise<LayerResponse<{ executionArn: string }>> {
  const videoId = input.videoId ?? "";
  const name = `${videoId}-${attempt}`;
  if (input.visuals === "clips" || input.visuals === "mixed") {
    const model = await prepareStep(deps, input.channelId ?? "", "video");
    if (!model.ok) return model;
    try {
      await model.data.providers.video.checkModel(model.data.setting.model);
    } catch (error) {
      if (error instanceof DomainException) return err(error.type, error.message);
      throw error;
    }
  }
  try {
    const res = await deps.sfn.send(
      new StartExecutionCommand({
        stateMachineArn: deps.stateMachineArn,
        name,
        input: JSON.stringify(input),
      }),
    );
    return ok({ executionArn: res.executionArn ?? "" });
  } catch (error) {
    if (error instanceof Error && error.name === "ExecutionAlreadyExists") {
      return ok({ executionArn: executionArnOf(deps.stateMachineArn, videoId, attempt) });
    }
    throw error;
  }
}

// Step 1: load upstream channel status and bibleStatus (cross-service read-only)
export async function buildLoadContext(
  deps: BuildDeps,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ status: string; bibleStatus: string }>> {
  const channelRead = new DynamoReadModel(deps.doc, deps.channelTable, ChannelReadTableSchema);
  const res = await channelRead.get({ owner: ctx.ownerId, id: input.channelId });
  if (!res.ok) return res;
  if (!res.data) return err("NotFound", `Channel "${input.channelId}" not found`);
  return ok({ status: res.data.status ?? "", bibleStatus: res.data.bibleStatus ?? "" });
}

// The channel's default art style
const ArtStyleReadTableSchema = defineDynamoTable({
  logicalName: "ArtStyleRead",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: z.object({ basePrompt: z.string(), negativePrompt: z.string().optional() }),
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

// Largest research notes text forwarded into later prompts
export const MAX_RESEARCH_PROMPT_CHARS = 30_000;
const SCRIPT_SUMMARY_CHARS = 600;
// YouTube's limit
const MAX_DESCRIPTION_CHARS = 5_000;
const MAX_CHAPTER_TITLE_CHARS = 100;
// Frame rate of the render worker
const RENDER_FPS = 30;

// Research notes of a build, cut to the prompt limit
export async function readResearchNotes(deps: BuildDeps, input: { channelId: string; videoId: string }): Promise<string> {
  const research = await getJson<{ notes?: JsonValue }>(deps.s3, deps.assetsBucket, workKey(input.channelId, input.videoId, "research.json"));
  const text = typeof research.notes === "string" ? research.notes : JSON.stringify(research.notes ?? {});
  return text.slice(0, MAX_RESEARCH_PROMPT_CHARS);
}

type ChannelRecord = z.output<typeof ChannelReadTableSchema.recordSchema>;
type PitchRecord = z.output<typeof PitchReadTableSchema.recordSchema>;

// Load the owner's channel and the pitch of that channel; a mismatched channel reads as NotFound
export async function loadChannelAndPitch(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ channel: ChannelRecord; pitch: PitchRecord }>> {
  const channelRead = new DynamoReadModel(deps.doc, deps.channelTable, ChannelReadTableSchema);
  const chRes = await channelRead.get({ owner: ctx.ownerId, id: input.channelId });
  if (!chRes.ok) return chRes;
  if (!chRes.data) return err("NotFound", `Channel "${input.channelId}" not found`);
  const pitchRead = new DynamoReadModel(deps.doc, deps.pitchTable, PitchReadTableSchema);
  const pitchRes = await pitchRead.get({ channelId: input.channelId, id: input.videoId });
  if (!pitchRes.ok) return pitchRes;
  if (!pitchRes.data) return err("NotFound", `Pitch "${input.videoId}" not found`);
  return ok({ channel: chRes.data, pitch: pitchRes.data });
}

// Picture style of a build: the channel's default art style, else the bible's (also when the style was deleted)
export async function resolveArtStyle(
  deps: Pick<BuildDeps, "doc" | "artStyleTable">,
  channel: ChannelRecord,
  ownerId: string,
): Promise<LayerResponse<{ basePrompt: string; negativePrompt: string }>> {
  if (channel.defaultArtStyleId && deps.artStyleTable) {
    const read = new DynamoReadModel(deps.doc, deps.artStyleTable, ArtStyleReadTableSchema);
    const res = await read.get({ owner: ownerId, id: channel.defaultArtStyleId });
    if (!res.ok) return res;
    if (res.data) return ok({ basePrompt: res.data.basePrompt, negativePrompt: res.data.negativePrompt ?? "" });
  }
  const artStyle = channel.bible?.artStyle;
  return ok({ basePrompt: artStyle?.basePrompt ?? "", negativePrompt: artStyle?.negativePrompt ?? "" });
}

export type VideoLength = { minMinutes: number; maxMinutes: number };

// Requested video length: the pitch's own, else the channel's; a length the scene limit cannot hold is refused before anything is paid
export function requestedLength(channel: ChannelRecord, pitch: PitchRecord): LayerResponse<VideoLength> {
  if (pitch.targetMinutes) return ok({ minMinutes: pitch.targetMinutes, maxMinutes: pitch.targetMinutes });
  const { minMinutes = 8, maxMinutes = 12 } = channel.bible?.length ?? {};
  if (maxMinutes > MAX_VIDEO_MINUTES) {
    return err("Validation", `The channel asks for videos of up to ${maxMinutes} minutes; the longest supported is ${MAX_VIDEO_MINUTES}. Shorten the length in the channel bible`);
  }
  return ok({ minMinutes, maxMinutes });
}

// Confirm the pitch exists and is approved before any build starts (the event itself is not trusted)
export async function verifyPitchApproved(
  deps: Pick<BuildDeps, "doc" | "pitchTable">,
  input: { channelId: string; pitchId: string },
): Promise<LayerResponse<{ approved: true }>> {
  const pitchRead = new DynamoReadModel(deps.doc, deps.pitchTable, PitchReadTableSchema);
  const res = await pitchRead.get({ channelId: input.channelId, id: input.pitchId });
  if (!res.ok) return res;
  if (!res.data) return err("NotFound", "Pitch not found");
  if (res.data.status !== "approved") return err("Conflict", "Pitch is not approved");
  return ok({ approved: true });
}

// Owner feedback from review comments of this video, limited to the given scopes
async function loadReviewFeedback(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  scopes: readonly string[],
): Promise<string[]> {
  const videoRead = new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema);
  const res = await videoRead.get({ channelId: input.channelId, id: input.videoId });
  if (!res.ok || !res.data) return [];
  return res.data.reviewComments.filter((c) => scopes.includes(c.scope)).map((c) => c.text);
}

// Owner comments that asked for a rebuild; their number is the script revision
export async function loadRebuildFeedback(
  deps: Pick<BuildDeps, "doc" | "videoTable">,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<string[]>> {
  return loadComments(deps, input, ["rebuild"]);
}

// Owner comments of the given scopes; a failed read must not pass as none
async function loadComments(
  deps: Pick<BuildDeps, "doc" | "videoTable">,
  input: { channelId: string; videoId: string },
  scopes: readonly string[],
): Promise<LayerResponse<string[]>> {
  const videoRead = new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema);
  const res = await videoRead.get({ channelId: input.channelId, id: input.videoId });
  if (!res.ok) return res;
  return ok((res.data?.reviewComments ?? []).filter((c) => scopes.includes(c.scope)).map((c) => c.text));
}

// The owner's own research as the notes the writer reads
function ownerNotes(research: Research): string {
  const facts = research.facts.map((f) => `- ${f.claim}${f.sourceUrl ? ` (${f.sourceUrl})` : ""}`);
  return [research.notes, ...(facts.length ? ["Facts:", ...facts] : [])].join("\n");
}

// Step 2: research notes -> S3; the owner's own research replaces the paid call
export async function buildResearch(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; pitchId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ researchKey: string }>> {
  const loaded = await loadChannelAndPitch(deps, input, ctx);
  if (!loaded.ok) return loaded;
  const { channel, pitch } = loaded.data;
  const length = requestedLength(channel, pitch);
  if (!length.ok) return length;
  const title = pitch.title ?? "Untitled";
  const key = workKey(input.channelId, input.videoId, "research.json");
  if (pitch.research?.origin === "owner") {
    await putJson(deps.s3, deps.assetsBucket, key, { title, notes: ownerNotes(pitch.research) });
    return ok({ researchKey: key });
  }

  const prep = await prepareStep(deps, input.channelId, "research");
  if (!prep.ok) return prep;
  const { setting, providers } = prep.data;
  const cap = await assertWithinCap(deps, input.channelId, input.videoId);
  if (!cap.ok) return cap;
  const { summary, productionPrompt } = pitch;
  const res = await providers.chat.complete({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    task: "research",
    messages: buildResearchPrompt({
      title,
      briefJson: JSON.stringify({ ...(pitch.brief ?? {}), summary, productionPrompt }),
      tone: channel.bible?.tone ?? "calm",
      chapters: chapterPlan(length.data.minMinutes, length.data.maxMinutes).chapters,
      instructions: await instructionsFor(deps, "research"),
    }),
    json: true,
    params: setting.params,
  });
  if (res.truncated) return rejectReply(deps, input, "research", setting, res, err("Upstream", TRUNCATED_REPLY_MESSAGE));
  let notes: JsonValue;
  try {
    notes = parseModelJson(res.data);
  } catch {
    notes = res.data;
  }
  await putJson(deps.s3, deps.assetsBucket, key, { title, notes });
  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step: "research",
    key: "research",
    provider: setting.provider,
    model: setting.model,
    ...usageUsd(res.usage, "chat"),
    units: (res.usage.inputTokens ?? 0) + (res.usage.outputTokens ?? 0),
  });
  return ok({ researchKey: key });
}

// Parse and validate finalize metadata JSON returned by the chat model
export function parseFinalizeResponse(
  raw: string,
): LayerResponse<{ title: string; description: string; tags: string[]; thumbText: string }> {
  let parsed: JsonValue;
  try {
    parsed = parseModelJson(raw);
  } catch {
    return err("Upstream", "Malformed metadata response from model: invalid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return err("Upstream", "Malformed metadata response from model: expected JSON object");
  }
  const record = parsed;
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const description = typeof record.description === "string" ? record.description.trim() : "";
  const thumbText = typeof record.thumbText === "string" ? record.thumbText.trim() : "";
  if (!title || !description) {
    return err("Upstream", "Malformed metadata response from model: expected non-empty title and description");
  }
  let tags: string[] = [];
  if (record.tags !== undefined) {
    if (!Array.isArray(record.tags) || !record.tags.every((t) => typeof t === "string")) {
      return err("Upstream", "Malformed metadata response from model: tags must be an array of strings");
    }
    tags = record.tags;
  }
  return ok({ title, description, tags, thumbText });
}

// Persist planned scenes.json to S3
export async function buildSaveScenes(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; scenes: RawScene[] },
): Promise<LayerResponse<{ scenesKey: string }>> {
  const key = workKey(input.channelId, input.videoId, "scenes.json");
  await putJson(deps.s3, deps.assetsBucket, key, input.scenes);
  const videoWrite = new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema);
  const updRes = await videoWrite.update(
    { channelId: input.channelId, id: input.videoId },
    {
      UpdateExpression: "SET scenesKey = :sk, sceneCount = :sc, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":sk": key, ":sc": input.scenes.length, ":now": Date.now() },
    },
  );
  if (!updRes.ok) return updRes;
  return ok({ scenesKey: key });
}

// Step 5a: scene numbers of the planned scenes and their concurrency, fanned out by the workflow Map state
export async function buildListScenes(
  deps: Pick<BuildDeps, "s3" | "assetsBucket">,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ scenes: Array<{ no: number }>; concurrency: number }>> {
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, workKey(input.channelId, input.videoId, "scenes.json"));
  return ok({ scenes: scenes.map((sc) => ({ no: sc.no })), concurrency: sceneConcurrency(scenes) });
}

// Longest wait per attempt for one clip job before the scene fails
const CLIP_MAX_WAIT_MS = 30 * 60 * 1000;
// A job still running this long after its submit is given up, so a later retry may pay for a new one
const CLIP_ABANDON_MS = 24 * 60 * 60 * 1000;

// Clip job of one scene, stored next to the clip; a failed job frees the slot for a new paid one
interface ClipJob {
  jobId?: string;
  submittedAt: number;
  failures: number;
  // Cost entry of this job (absent on older jobs: the clip key)
  costKey?: string;
  // Attempt that is waiting for the job, and since when (absent: since the submit)
  attempt?: number;
  waitFrom?: number;
}

// Submit a scene's clip once, then check it on every later call until it is stored
async function ensureClip(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; attempt?: number },
  scene: RawScene,
  setting: ModelStepConfig,
  provider: VideoProvider,
): Promise<LayerResponse<{ pending: boolean }>> {
  const clipKey = sceneAssetKey(input.channelId, input.videoId, scene, "video");
  if (await s3ObjectExists(deps.s3, deps.assetsBucket, clipKey)) return ok({ pending: false });

  const jobKey = `${clipKey}.json`;
  const job: ClipJob = (await s3ObjectExists(deps.s3, deps.assetsBucket, jobKey))
    ? await getJson<ClipJob>(deps.s3, deps.assetsBucket, jobKey)
    : { submittedAt: 0, failures: 0 };

  if (!job.jobId) {
    const cap = await assertWithinCap(deps, input.channelId, input.videoId);
    if (!cap.ok) return cap;
    const audioKey = sceneAssetKey(input.channelId, input.videoId, scene, "tts");
    const audio = await deps.s3.send(new GetObjectCommand({ Bucket: deps.assetsBucket, Key: audioKey }));
    const costKey = await newCostKey(deps, input, clipKey);
    const { jobId } = await provider.submit({
      model: setting.model,
      prompt: scene.visualPrompt,
      minSeconds: mp3DurationSec(await audio.Body!.transformToByteArray()) ?? scene.estSeconds,
      // The provider answers a known key with its old job, so a second purchase needs a new one
      requestKey: `${costKey}#${job.failures}`,
    });
    await putJson(deps.s3, deps.assetsBucket, jobKey, { failures: job.failures, jobId, costKey, submittedAt: Date.now(), attempt: input.attempt });
    return ok({ pending: true });
  }

  const state = await provider.check(job.jobId);
  if (state.status === "running") {
    const now = Date.now();
    // Only a real "still running" answer gives the job up; a failed poll says nothing about it
    if (!state.unreachable && now - job.submittedAt >= CLIP_ABANDON_MS) {
      await putJson(deps.s3, deps.assetsBucket, jobKey, { submittedAt: 0, failures: job.failures + 1 });
      return err("Upstream", `Clip of scene ${scene.no} is stuck and was given up; retry to submit a new one`);
    }
    // A retry gets its own wait on the same paid job
    let waitFrom = job.waitFrom ?? job.submittedAt;
    if (job.attempt !== input.attempt) {
      waitFrom = now;
      await putJson(deps.s3, deps.assetsBucket, jobKey, { ...job, attempt: input.attempt, waitFrom });
    }
    if (now - waitFrom < CLIP_MAX_WAIT_MS) return ok({ pending: true });
    return err("Upstream", `Clip of scene ${scene.no} did not finish within ${CLIP_MAX_WAIT_MS / 60_000} minutes; retry to keep waiting`);
  }

  const failed = state.status === "failed";
  // The cost comes first: if storing the clip fails, the next check downloads the same paid job again
  if (!failed || state.usage.usd) {
    await recordStepCost(deps, {
      channelId: input.channelId,
      videoId: input.videoId,
      step: "clip",
      key: failed ? `${clipKey}-failed-${job.submittedAt}` : job.costKey ?? clipKey,
      failed,
      provider: setting.provider,
      model: setting.model,
      ...usageUsd(state.usage, "video"),
      units: 1,
    });
  }
  if (state.status === "failed") {
    await putJson(deps.s3, deps.assetsBucket, jobKey, { submittedAt: 0, failures: job.failures + 1 });
    return err("Upstream", `Clip of scene ${scene.no} ${state.message}`);
  }
  await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: clipKey, Body: state.clip, ContentType: "video/mp4" }));
  return ok({ pending: false });
}

// Step 5b: idempotently generate one scene's narration and image or clip into S3 (content-hashed keys, cost recorded per key)
// A clip takes minutes, so the workflow calls this again while the result is pending
export async function buildSceneAssets(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; no: number; attempt?: number },
  ctx?: RequestContext,
): Promise<LayerResponse<{ no: number; pending: boolean }>> {
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, workKey(input.channelId, input.videoId, "scenes.json"));
  const scene = scenes.find((sc) => sc.no === input.no);
  if (!scene) return err("NotFound", `Scene ${input.no} not found`);

  const isClip = scene.visual === "video";
  const visualPrep = await prepareStep(deps, input.channelId, isClip ? "video" : "image");
  if (!visualPrep.ok) return visualPrep;
  const voicePrep = await prepareStep(deps, input.channelId, "voice");
  if (!voicePrep.ok) return voicePrep;
  const { setting: visualSetting, providers: visualProviders } = visualPrep.data;
  const { setting: voiceSetting, providers: voiceProviders } = voicePrep.data;
  let voiceId = "onyx";
  if (ctx) {
    const chRes = await new DynamoReadModel(deps.doc, deps.channelTable, ChannelReadTableSchema).get({
      owner: ctx.ownerId,
      id: input.channelId,
    });
    if (chRes.ok && chRes.data?.bible?.narrator?.voiceId) voiceId = chRes.data.bible.narrator.voiceId;
  }

  const imgKey = sceneAssetKey(input.channelId, input.videoId, scene, "image");
  const audioKey = sceneAssetKey(input.channelId, input.videoId, scene, "tts");

  if (!isClip && !(await s3ObjectExists(deps.s3, deps.assetsBucket, imgKey))) {
    const cap = await assertWithinCap(deps, input.channelId, input.videoId);
    if (!cap.ok) return cap;
    const img = await visualProviders.image.generate({
      model: visualSetting.model,
      fallbackModel: visualSetting.fallbackModel,
      prompt: scene.visualPrompt,
      size: "1280x720",
    });
    await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: imgKey, Body: img.data, ContentType: imageContentType(img.data) }));
    await recordStepCost(deps, {
      channelId: input.channelId,
      videoId: input.videoId,
      step: "image",
      key: await newCostKey(deps, input, imgKey),
      provider: visualSetting.provider,
      model: visualSetting.model,
      ...usageUsd(img.usage, "image"),
      units: 1,
    });
  }

  if (!(await s3ObjectExists(deps.s3, deps.assetsBucket, audioKey))) {
    const cap = await assertWithinCap(deps, input.channelId, input.videoId);
    if (!cap.ok) return cap;
    const audio = await voiceProviders.speech.synthesize({
      model: voiceSetting.model,
      fallbackModel: voiceSetting.fallbackModel,
      voice: typeof voiceSetting.params.voice === "string" ? voiceSetting.params.voice : voiceId,
      text: scene.speech,
      params: voiceSetting.params,
    });
    await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: audioKey, Body: audio.data, ContentType: "audio/mpeg" }));
    await recordStepCost(deps, {
      channelId: input.channelId,
      videoId: input.videoId,
      step: "voice",
      key: await newCostKey(deps, input, audioKey),
      provider: voiceSetting.provider,
      model: voiceSetting.model,
      ...usageUsd(audio.usage, "speech"),
      units: 1,
    });
  }

  // The clip comes after the narration, whose length it has to cover
  if (!isClip) return ok({ no: input.no, pending: false });
  const clip = await ensureClip(deps, input, scene, visualSetting, visualProviders.video);
  if (!clip.ok) return clip;
  return ok({ no: input.no, pending: clip.data.pending });
}

// YouTube refuses angle brackets
const stripAngles = (text: string) => text.replace(/[<>]/g, "");

// Seconds a scene stays on screen: its pause and MP3 length in whole frames, as rendered; undefined when it cannot be read
async function renderedSceneSec(
  deps: Pick<BuildDeps, "s3" | "assetsBucket">,
  audioKey: string,
  pauseSec: number,
): Promise<number | undefined> {
  try {
    const audio = await deps.s3.send(new GetObjectCommand({ Bucket: deps.assetsBucket, Key: audioKey }));
    const seconds = mp3DurationSec(await audio.Body!.transformToByteArray());
    return seconds === undefined ? undefined : Math.ceil(Math.max(1, seconds + pauseSec) * RENDER_FPS) / RENDER_FPS;
  } catch (error) {
    const e = error as Error | object | null | undefined;
    if (!isS3NotFound(e) && !isS3Forbidden(e)) throw error;
    return undefined;
  }
}

// Chapter list of the description; empty when any narration length is unknown, so no time is invented
async function chapterBlock(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  titles: string[],
  scenes: RawScene[],
): Promise<string> {
  const names = titles.map((t) => cutText(stripAngles(t).replace(/\s+/g, " ").trim(), MAX_CHAPTER_TITLE_CHARS));
  if (names.length < 3 || names.some((name) => !name)) return "";
  const lengths = await Promise.all(
    scenes.map((s) =>
      renderedSceneSec(deps, sceneAssetKey(input.channelId, input.videoId, s, "tts"), s.pause ? PAUSE_SEC : 0),
    ),
  );
  if (lengths.includes(undefined)) return "";
  const chapters = names.map((title, index) => ({
    title,
    durationSec: scenes.reduce((sum, s, i) => (s.chapter === index + 1 ? sum + lengths[i]! : sum), 0),
  }));
  const stamps = chapterStamps(chapters);
  return stamps ? `\n\nChapters:\n${stamps}` : "";
}

// Add the chapter times, cutting the model's text so that the whole fits YouTube's limit
async function withChapterTimes(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  description: string,
  titles: string[],
  scenes: RawScene[],
): Promise<string> {
  const block = await chapterBlock(deps, input, titles, scenes);
  return `${cutText(stripAngles(description), MAX_DESCRIPTION_CHARS - block.length)}${block}`;
}

// The approved pitch picture, used until the owner asks for a rebuild or another thumbnail; undefined when there is none
async function approvedPicture(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  pitch: PitchRecord,
): Promise<LayerResponse<Uint8Array | undefined>> {
  // Pitches older than the pitch editor have no source and keep getting a new picture
  if (!pitch.source || !pitch.conceptThumbKey) return ok(undefined);
  const requests = await loadComments(deps, input, ["thumbnail", "rebuild"]);
  if (!requests.ok) return requests;
  if (requests.data.length) return ok(undefined);
  try {
    const picture = await deps.s3.send(new GetObjectCommand({ Bucket: deps.assetsBucket, Key: pitch.conceptThumbKey }));
    return ok(await picture.Body!.transformToByteArray());
  } catch (error) {
    // Pitch pictures expire
    const e = error as Error | object | null | undefined;
    if (!isS3NotFound(e) && !isS3Forbidden(e)) throw error;
    return ok(undefined);
  }
}

// The chapter list as withChapterTimes writes it
const CHAPTER_BLOCK = /\n\nChapters:\n(\d+:\d{2} [^\n]*(?:\n\d+:\d{2} [^\n]*)*)/;

// A rerender keeps the package the owner reviewed; only the chapter times follow the new narration. Undefined when a new one is due
async function keepPackage(deps: BuildDeps, input: { channelId: string; videoId: string }): Promise<LayerResponse<string | undefined>> {
  const key = { channelId: input.channelId, id: input.videoId };
  const video = await new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema).get(key);
  if (!video.ok) return video;
  const pkg = video.data?.package;
  if (!pkg || video.data?.rerenderRevision !== scriptRevision(video.data?.reviewComments ?? [])) return ok(undefined);

  const block = pkg.description.match(CHAPTER_BLOCK);
  if (!block) return ok(pkg.thumbKey);
  const read = <T>(file: WorkFile) => getJson<T>(deps.s3, deps.assetsBucket, workKey(input.channelId, input.videoId, file));
  const script = await read<{ chapters?: Array<{ title: string }> }>("script.json");
  const titles = script.chapters?.map((c) => c.title) ?? [];
  // The owner may have renamed the chapters in the description
  const shown = block[1]!.split("\n").map((line) => line.replace(/^\S+ /, ""));
  const renewed = await chapterBlock(deps, input, shown.length === titles.length ? shown : titles, await read<RawScene[]>("scenes.json"));
  const description = pkg.description.replace(CHAPTER_BLOCK, () => renewed).slice(0, MAX_DESCRIPTION_CHARS);
  if (description === pkg.description) return ok(pkg.thumbKey);
  const updated = await new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema).update(key, {
    UpdateExpression: "SET #pkg.description = :d",
    ExpressionAttributeNames: { "#pkg": "package" },
    ExpressionAttributeValues: { ":d": description },
  });
  return updated.ok ? ok(pkg.thumbKey) : updated;
}

// Step 6: generate YouTube metadata, and the thumbnail unless the pitch picture is used
export async function buildFinalize(
  deps: BuildDeps,
  // `revise`: the owner's comment asks for a new package
  input: { channelId: string; videoId: string; revise?: boolean },
  ctx: RequestContext,
): Promise<LayerResponse<{ thumbKey: string }>> {
  if (!input.revise) {
    const kept = await keepPackage(deps, input);
    if (!kept.ok) return kept;
    if (kept.data) return ok({ thumbKey: kept.data });
  }
  const current = input.revise
    ? await new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema).get({ channelId: input.channelId, id: input.videoId })
    : ok(null);
  if (!current.ok) return current;
  // Only a repeated revision job meets a chat thumbnail being drawn; it must not pay
  if (current.data?.thumbRun) return err("Conflict", "A new thumbnail is still being drawn");
  const metaPrep = await prepareStep(deps, input.channelId, "metadata");
  if (!metaPrep.ok) return metaPrep;
  const { setting: metaSetting, providers: metaProviders } = metaPrep.data;
  const cap = await assertWithinCap(deps, input.channelId, input.videoId, { finalizing: true });
  if (!cap.ok) return cap;

  const loaded = await loadChannelAndPitch(deps, input, ctx);
  if (!loaded.ok) return loaded;
  const { channel, pitch } = loaded.data;
  const picture = await approvedPicture(deps, input, pitch);
  if (!picture.ok) return picture;
  // Checked before the paid metadata call
  const thumbPrep = picture.data ? null : await prepareStep(deps, input.channelId, "thumbnail");
  if (thumbPrep && !thumbPrep.ok) return thumbPrep;
  const script = await getJson<{ hook: string; body: string; chapters?: Array<{ title: string }> }>(
    deps.s3,
    deps.assetsBucket,
    workKey(input.channelId, input.videoId, "script.json"),
  );
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, workKey(input.channelId, input.videoId, "scenes.json"));
  const chapterTitles = script.chapters?.map((c) => c.title) ?? [];
  const feedback = await loadReviewFeedback(deps, input, ["metadata", "thumbnail"]);
  const metaRes = await metaProviders.chat.complete({
    model: metaSetting.model,
    fallbackModel: metaSetting.fallbackModel,
    task: "metadata",
    messages: buildMetadataPrompt({
      title: pitch.title ?? "Untitled",
      scriptSummary: `${script.hook} ${script.body}`.slice(0, SCRIPT_SUMMARY_CHARS),
      chapters: chapterTitles,
      titleRules: channel.bible?.titleRules,
      thumbnailRules: channel.bible?.thumbnailRules,
      ownerFeedback: feedback,
      instructions: await instructionsFor(deps, "metadata"),
    }),
    json: true,
  });
  const parsed = metaRes.truncated ? err("Upstream", TRUNCATED_REPLY_MESSAGE) : parseFinalizeResponse(metaRes.data);
  if (!parsed.ok) return rejectReply(deps, input, "finalize", metaSetting, metaRes, parsed);
  let image = picture.data;
  let thumbUsage = { usd: 0, estimated: false };
  if (thumbPrep) {
    const thumbCap = await assertWithinCap(deps, input.channelId, input.videoId, { finalizing: true });
    if (!thumbCap.ok) return thumbCap;
    const style = await resolveArtStyle(deps, channel, ctx.ownerId);
    if (!style.ok) return style;
    const { setting, providers } = thumbPrep.data;
    const thumb = await providers.image.generate({
      model: setting.model,
      fallbackModel: setting.fallbackModel,
      prompt: buildThumbnailPrompt({ basePrompt: style.data.basePrompt, hook: script.hook, words: parsed.data.thumbText }),
      size: "1280x720",
    });
    image = thumb.data;
    thumbUsage = usageUsd(thumb.usage, "image");
  }
  if (!image) return err("Upstream", "No thumbnail picture");
  const thumbKey = thumbObjectKey(input.channelId, input.videoId);
  await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: thumbKey, Body: image, ContentType: imageContentType(image) }));

  // A revision changes no frame, so the rendered file stays on the package
  const videoKey = current.data?.package?.videoKey;
  const pkg: VideoPackage = {
    ...(videoKey ? { videoKey } : {}),
    title: parsed.data.title,
    description: await withChapterTimes(deps, input, parsed.data.description, chapterTitles, scenes),
    tags: parsed.data.tags,
    thumbKey,
    // The words that are really on the picture
    thumbText: picture.data ? pitch.thumbText ?? "" : parsed.data.thumbText,
  };

  const metaUsage = usageUsd(metaRes.usage, "chat");
  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step: "finalize",
    key: await newCostKey(deps, input, "finalize"),
    provider: metaSetting.provider,
    model: metaSetting.model,
    usd: metaUsage.usd + thumbUsage.usd,
    estimated: metaUsage.estimated || thumbUsage.estimated,
    units: 1,
  });
  // Alias #pkg safely with dedicated update to keep expression names clean
  const videoWrite = new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema);
  const updRes = await videoWrite.update(
    { channelId: input.channelId, id: input.videoId },
    {
      UpdateExpression: "SET #pkg = :pkg",
      ExpressionAttributeNames: { "#pkg": "package" },
      ExpressionAttributeValues: { ":pkg": pkg },
    },
  );
  if (!updRes.ok) return updRes;
  return ok({ thumbKey });
}

// Artifacts a resumable step needs before it can run again; those of an older script revision do not count
export async function buildCheckArtifacts(
  deps: Pick<BuildDeps, "s3" | "assetsBucket" | "doc" | "videoTable">,
  input: { channelId: string; videoId: string; step: string },
): Promise<LayerResponse<{ present: boolean }>> {
  const { channelId, videoId, step } = input;
  const exists = (key: string) => s3ObjectExists(deps.s3, deps.assetsBucket, key);
  if (step === "research") return ok({ present: true });
  if (step === "script") return ok({ present: await exists(workKey(channelId, videoId, "research.json")) });

  const read = async <T>(file: WorkFile): Promise<T | null> => {
    const key = workKey(channelId, videoId, file);
    return (await exists(key)) ? getJson<T>(deps.s3, deps.assetsBucket, key) : null;
  };
  const allExist = async (keys: string[]) => {
    for (const key of keys) if (!(await exists(key))) return false;
    return true;
  };
  const rebuilds = await loadRebuildFeedback(deps, input);
  if (!rebuilds.ok) return rebuilds;
  const isCurrent = (part: { revision?: number }) => (part.revision ?? 0) === rebuilds.data.length;

  const script = await read<{ hook: string; body: string; revision?: number }>("script.json");
  if (!script || !isCurrent(script)) return ok({ present: false });
  if (step === "planScenes") return ok({ present: true });

  const scenes = await read<RawScene[]>("scenes.json");
  if (!scenes || !scenes.every(isCurrent)) return ok({ present: false });
  // Scripts saved without a revision come from builds whose scenes could reword the narration
  const told = scenes.map((sc) => sc.speech).join(" ");
  if (script.revision !== undefined && !sameWords(told, `${script.hook} ${script.body}`)) return ok({ present: false });
  if (step === "assets") return ok({ present: true });

  const visualKey = (sc: RawScene) => sceneAssetKey(channelId, videoId, sc, sc.visual === "video" ? "video" : "image");
  const audioKey = (sc: RawScene) => sceneAssetKey(channelId, videoId, sc, "tts");
  const assetKeys = scenes.flatMap((sc) => [visualKey(sc), audioKey(sc)]);
  switch (step) {
    case "finalize":
      return ok({ present: await allExist(assetKeys) });
    case "manifest": {
      const video = await new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema).get({ channelId, id: videoId });
      if (!video.ok) return video;
      const thumb = video.data?.package?.thumbKey ?? thumbObjectKey(channelId, videoId);
      return ok({ present: await allExist([...assetKeys, thumb]) });
    }
    case "render": {
      const manifest = await read<{ scenes: ManifestSceneInput[] }>("manifest.json");
      const used = manifest?.scenes.flatMap((sc) => [sc.visual === "video" ? sc.clipKey : sc.imageKey, sc.audioKey]);
      return ok({ present: used?.join() === assetKeys.join() });
    }
    default:
      return ok({ present: false });
  }
}

// Assumed OpenRouter speech MP3 bitrate used to estimate clip duration from object size (verified in H6)
export const MP3_BITRATE_BPS = 128_000;
const RENDER_JOB_TTL_SECONDS = 24 * 60 * 60;

// Narration length estimated from the MP3 object size; the fallback when the object is absent or empty
async function narrationDurationSec(deps: Pick<BuildDeps, "s3" | "assetsBucket">, audioKey: string, fallback: number): Promise<number> {
  try {
    const head = await deps.s3.send(new HeadObjectCommand({ Bucket: deps.assetsBucket, Key: audioKey }));
    const bytes = head.ContentLength;
    if (typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0) {
      return Math.max(1, Number(((bytes * 8) / MP3_BITRATE_BPS).toFixed(3)));
    }
  } catch (error) {
    const e = error as Error | object | null | undefined;
    if (!isS3NotFound(e) && !isS3Forbidden(e)) throw error;
  }
  return fallback;
}

// Step 7: load manifest inputs from scenes.json with duration derived from narration MP3 size
export async function buildLoadManifestInputs(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ scenes: ManifestSceneInput[] }>> {
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, workKey(input.channelId, input.videoId, "scenes.json"));
  const resolved = await Promise.all(
    scenes.map(async (s): Promise<ManifestSceneInput> => {
      const audioKey = sceneAssetKey(input.channelId, input.videoId, s, "tts");
      const durationSec = await narrationDurationSec(deps, audioKey, s.estSeconds);
      return {
        no: s.no,
        ...(s.visual === "video"
          ? { visual: "video", clipKey: sceneAssetKey(input.channelId, input.videoId, s, "video") }
          : { visual: "image", imageKey: sceneAssetKey(input.channelId, input.videoId, s, "image") }),
        audioKey,
        durationSec,
        overlayText: s.overlayText,
        ...(s.motion ? { motion: s.motion } : {}),
        ...(s.pause ? { pause: true } : {}),
      };
    }),
  );
  return ok({ scenes: resolved });
}

// Persist manifest.json and durationSec
export async function buildSaveManifest(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; manifest: { totalDurationSec: number } },
): Promise<LayerResponse<{ manifestKey: string }>> {
  const key = workKey(input.channelId, input.videoId, "manifest.json");
  await putJson(deps.s3, deps.assetsBucket, key, input.manifest);
  const videoWrite = new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema);
  const updRes = await videoWrite.update(
    { channelId: input.channelId, id: input.videoId },
    {
      UpdateExpression: "SET manifestKey = :mk, durationSec = :dur, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":mk": key, ":dur": input.manifest.totalDurationSec, ":now": Date.now() },
    },
  );
  if (!updRes.ok) return updRes;
  return ok({ manifestKey: key });
}

// Step 8a: idempotently create queued RenderJob item before Step Functions dispatches SQS waitForTaskToken message
export async function buildEnqueueRender(
  deps: Pick<BuildDeps, "doc" | "renderJobTable">,
  input: { channelId: string; videoId: string; attempt?: number },
): Promise<LayerResponse<{ jobId: string; manifestKey: string }>> {
  if (!deps.renderJobTable) {
    return err("Upstream", "RENDER_JOB_TABLE_NAME is not configured");
  }
  const attempt = input.attempt ?? 1;
  const jobId = createHash("sha256").update(`${input.videoId}:${attempt}`).digest("hex").slice(0, 26).toUpperCase();
  const manifestKey = workKey(input.channelId, input.videoId, "manifest.json");
  const outputKey = finalVideoKey(input.channelId, input.videoId);
  const nowMs = Date.now();
  const renderJobWrite = new DynamoWriteModel(deps.doc, deps.renderJobTable, RenderJobTableSchema);
  const putRes = await renderJobWrite.put(
    {
      id: jobId,
      videoId: input.videoId,
      channelId: input.channelId,
      status: "queued",
      attempts: 0,
      manifestKey,
      outputKey,
      attempt,
      enqueuedAt: nowMs,
      expiresAt: Math.floor(nowMs / 1000) + RENDER_JOB_TTL_SECONDS,
    },
    { conditionExpression: "attribute_not_exists(id)" },
  );
  if (!putRes.ok && putRes.error.type !== "Conflict") return putRes;
  return ok({ jobId, manifestKey });
}

// Smallest plausible rendered mp4 and the body marker of the retired stub renderer
export const MIN_VIDEO_BYTES = 10_000;
const STUB_BODY_MARKER = "VF_RENDER_STUB_MP4";

// Verify that a real rendered mp4 exists at the final key (missing, tiny, wrong type or stub body are all Conflict)
export async function buildVerifyRender(
  deps: Pick<BuildDeps, "s3" | "assetsBucket">,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ bytes: number; contentType: string }>> {
  const key = finalVideoKey(input.channelId, input.videoId);
  let head;
  try {
    head = await deps.s3.send(new HeadObjectCommand({ Bucket: deps.assetsBucket, Key: key }));
  } catch (error) {
    const e = error as Error | object | null | undefined;
    if (isS3NotFound(e) || isS3Forbidden(e)) return err("Conflict", "Rendered video is missing");
    throw error;
  }
  const bytes = head.ContentLength ?? 0;
  if (bytes < MIN_VIDEO_BYTES) return err("Conflict", "Rendered video is too small");
  const contentType = head.ContentType ?? "";
  if (contentType !== "video/mp4") return err("Conflict", "Rendered video has the wrong content type");
  const first = await deps.s3.send(new GetObjectCommand({ Bucket: deps.assetsBucket, Key: key, Range: "bytes=0-63" }));
  const head64 = first.Body ? await first.Body.transformToString("latin1") : "";
  if (head64.includes(STUB_BODY_MARKER)) return err("Conflict", "Rendered video is a stub");
  return ok({ bytes, contentType });
}

// Publish production event to EventBridge
export async function publishProductionEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: JsonValue,
): Promise<LayerResponse<{ published: boolean }>> {
  const res = await events.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: busName,
          Source: "vf.production",
          DetailType: detailType,
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );
  if ((res.FailedEntryCount ?? 0) > 0) {
    return err("Upstream", `Failed to publish ${detailType}`);
  }
  return ok({ published: true });
}
