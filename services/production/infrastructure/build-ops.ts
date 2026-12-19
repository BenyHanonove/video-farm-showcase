// External AWS SDK clients
import { GetCommand, PutCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Shared helpers, provider factory, and prompt templates
import { ConfigError, err, newId, ok, type LayerResponse, type ModelStep, type ModelStepConfig, type RequestContext, type Stage } from "@vf/shared";
import {
  buildMetadataPrompt,
  buildResearchPrompt,
  buildScenesPrompt,
  buildScriptPrompt,
  createProviders,
} from "@vf/providers";

// Domain video types
import type { CostEntry, RawScene, VideoPackage } from "@vf/production/domain/video";

export interface BuildDeps {
  doc: DynamoDBDocumentClient;
  s3: S3Client;
  ssm: SSMClient;
  sfn: SFNClient;
  events: EventBridgeClient;
  stage: Stage;
  videoTable: string;
  channelTable: string;
  modelTable: string;
  pitchTable: string;
  assetsBucket: string;
  busName: string;
  stateMachineArn: string;
  renderJobTable?: string;
  providersFactory?: typeof createProviders;
}

// Deterministic S3 key for a generated scene image or narration asset
export function assetKey(videoId: string, sceneId: string, kind: "image" | "tts"): string {
  return `videos/${videoId}/assets/${sceneId}.${kind === "image" ? "png" : "mp3"}`;
}

const ASSET_GENERATION_CONCURRENCY = 3;

// Per-video promise chain to serialize read-modify-write cost upserts under bounded concurrency
const costWriteChains = new Map<string, Promise<void>>();

function isS3NotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

async function s3ObjectExists(s3: S3Client, bucket: string, key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    if (isS3NotFound(error)) return false;
    throw error;
  }
}

// Bounded p-limit-style worker pool with per-item error collection
async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<Array<{ item: T; error: unknown }>> {
  const errors: Array<{ item: T; error: unknown }> = [];
  let index = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (index < items.length) {
      const current = items[index++];
      if (current === undefined) break;
      try {
        await worker(current);
      } catch (error) {
        errors.push({ item: current, error });
      }
    }
  });

  await Promise.all(runners);
  return errors;
}

export type StepConfig = ModelStepConfig;

// Parse and validate a step config JSON payload; mock fallback only outside live stage
export function parseStepConfig(
  raw: string | undefined,
  step: string,
  stage: Stage = process.env.STAGE === "live" ? "live" : "dev",
): StepConfig {
  if (raw === undefined || raw.trim() === "") {
    if (stage !== "live") {
      return { provider: "mock", model: "mock", params: {} };
    }
    throw new ConfigError(`Missing model step config for step "${step}" in live stage`, [step]);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError(`Invalid JSON in model step config for step "${step}"`, [step]);
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ConfigError(`Model step config for step "${step}" must be a JSON object`, [step]);
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.model !== "string" || record.model.trim() === "") {
    throw new ConfigError(`Model step config for step "${step}" is missing required "model" field`, [step]);
  }

  const result: StepConfig = {
    provider: record.provider as StepConfig["provider"],
    model: record.model,
    params: (record.params as Record<string, unknown> | undefined) ?? {},
  };
  if (typeof record.fallbackModel === "string") {
    result.fallbackModel = record.fallbackModel;
  }
  return result;
}

// Resolve a model step from upstream ModelSetting or SSM default
async function resolveStep(deps: BuildDeps, channelId: string, step: ModelStep): Promise<ModelStepConfig> {
  const res = await deps.doc.send(new GetCommand({ TableName: deps.modelTable, Key: { channelId, step } }));
  if (res.Item) {
    const r = res.Item as ModelStepConfig;
    return {
      provider: r.provider,
      model: r.model,
      params: r.params ?? {},
      ...(typeof r.fallbackModel === "string" && r.fallbackModel.trim() !== ""
        ? { fallbackModel: r.fallbackModel }
        : {}),
    };
  }
  const param = await deps.ssm.send(new GetParameterCommand({ Name: `/vf/${deps.stage}/defaults/${step}` }));
  return parseStepConfig(param.Parameter?.Value, step, deps.stage);
}

// Idempotently upsert a step/asset cost entry keyed by `key` and record step status on the Video item
export async function recordStepCost(
  deps: BuildDeps,
  input: {
    channelId: string;
    videoId: string;
    step: string;
    key: string;
    usd: number;
    provider?: string;
    model?: string;
    units?: number;
    extraSet?: { expr: string; values: Record<string, unknown> };
  },
): Promise<void> {
  const lockKey = `${input.channelId}:${input.videoId}`;
  const prev = costWriteChains.get(lockKey) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(async () => {
    const existingRes = await deps.doc.send(
      new GetCommand({
        TableName: deps.videoTable,
        Key: { channelId: input.channelId, id: input.videoId },
      }),
    );
    const existing = ((existingRes.Item as { costEntries?: CostEntry[] } | undefined)?.costEntries ?? []).slice();
    const entry: CostEntry = {
      step: input.step,
      provider: input.provider ?? "unknown",
      model: input.model ?? "unknown",
      usd: input.usd,
      units: input.units ?? 1,
      key: input.key,
    };
    const matchIdx = existing.findIndex((e) => e.key === input.key);
    if (matchIdx >= 0) {
      existing[matchIdx] = entry;
    } else {
      existing.push(entry);
    }

    const now = Date.now();
    const extraExpr = input.extraSet ? `, ${input.extraSet.expr}` : "";
    await deps.doc.send(
      new UpdateCommand({
        TableName: deps.videoTable,
        Key: { channelId: input.channelId, id: input.videoId },
        UpdateExpression: `SET costEntries = :entries, #steps.#s = :state, #ts = :now${extraExpr}`,
        ExpressionAttributeNames: { "#steps": "steps", "#s": input.step, "#ts": "timestamp" },
        ExpressionAttributeValues: {
          ":entries": existing,
          ":state": { status: "done", startedAt: now, finishedAt: now, attempts: 1, costUsd: entry.usd },
          ":now": now,
          ...(input.extraSet?.values ?? {}),
        },
      }),
    );
  });

  costWriteChains.set(lockKey, next);
  try {
    await next;
  } finally {
    if (costWriteChains.get(lockKey) === next) {
      costWriteChains.delete(lockKey);
    }
  }
}

// Put a JSON object into S3
async function putJson(s3: S3Client, bucket: string, key: string, data: unknown): Promise<void> {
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
async function getJson<T>(s3: S3Client, bucket: string, key: string): Promise<T> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const text = await res.Body!.transformToString();
  return JSON.parse(text) as T;
}

// Start the build Step Functions execution with a deterministic name (${videoId}-${attempt})
export async function startWorkflow(
  deps: BuildDeps,
  input: { videoId?: string; attempt?: number } & Record<string, unknown>,
  attempt: number = input.attempt ?? 1,
): Promise<LayerResponse<{ executionArn: string }>> {
  const videoId = input.videoId ?? "";
  const name = `${videoId}-${attempt}`;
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
      const executionArn = `${deps.stateMachineArn.replace(":stateMachine:", ":execution:")}:${name}`;
      return ok({ executionArn });
    }
    throw error;
  }
}

// Step 1: load upstream channel status and bibleStatus
export async function buildLoadContext(
  deps: BuildDeps,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ status: string; bibleStatus: string }>> {
  const res = await deps.doc.send(new GetCommand({ TableName: deps.channelTable, Key: { owner: ctx.ownerId, id: input.channelId } }));
  if (!res.Item) return err("NotFound", `Channel "${input.channelId}" not found`);
  const ch = res.Item as { status: string; bibleStatus: string };
  return ok({ status: ch.status, bibleStatus: ch.bibleStatus });
}

// Step 2: research notes -> S3
export async function buildResearch(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; pitchId: string },
): Promise<LayerResponse<{ researchKey: string }>> {
  const setting = await resolveStep(deps, input.channelId, "research");
  const pitch = (await deps.doc.send(new GetCommand({ TableName: deps.pitchTable, Key: { channelId: input.channelId, id: input.pitchId } }))).Item as
    | { title?: string; brief?: unknown }
    | undefined;
  const providers = createProviders(setting.provider, process.env.OPENROUTER_API_KEY);
  const res = await providers.chat.complete({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    messages: buildResearchPrompt({ title: pitch?.title ?? "Untitled", briefJson: JSON.stringify(pitch?.brief ?? {}), tone: "calm" }),
    json: true,
    params: setting.params,
  });
  const key = `videos/${input.channelId}/${input.videoId}/research.json`;
  await putJson(deps.s3, deps.assetsBucket, key, { raw: res.data });
  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step: "research",
    key: "research",
    provider: setting.provider,
    model: setting.model,
    usd: res.usage.usd ?? 0,
    units: (res.usage.inputTokens ?? 0) + (res.usage.outputTokens ?? 0),
  });
  return ok({ researchKey: key });
}

// Parse and validate script JSON returned by the chat model
export function parseScriptResponse(raw: string): LayerResponse<{ hook: string; body: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return err("Upstream", "Malformed script response from model: invalid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return err("Upstream", "Malformed script response from model: expected JSON object");
  }
  const record = parsed as Record<string, unknown>;
  const hook = typeof record.hook === "string" ? record.hook.trim() : "";
  const body = typeof record.body === "string" ? record.body.trim() : "";
  if (!hook || !body) {
    return err("Upstream", "Malformed script response from model: expected non-empty hook and body");
  }
  return ok({ hook, body });
}

// Parse and validate scene breakdown JSON returned by the chat model
export function parseScenesResponse(raw: string): LayerResponse<RawScene[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return err("Upstream", "Malformed scenes response from model: invalid JSON");
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).scenes)
      ? ((parsed as Record<string, unknown>).scenes as unknown[])
      : null;
  if (!items || items.length === 0) {
    return err("Upstream", "Malformed scenes response from model: expected non-empty scenes array");
  }
  const scenes: RawScene[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return err("Upstream", `Malformed scenes response from model: scene ${i + 1} must be an object`);
    }
    const r = item as Record<string, unknown>;
    const narration = typeof r.narration === "string" ? r.narration.trim() : "";
    const imagePrompt = typeof r.imagePrompt === "string" ? r.imagePrompt.trim() : "";
    const overlayText = typeof r.overlayText === "string" ? r.overlayText : "";
    const estSeconds = typeof r.estSeconds === "number" && Number.isFinite(r.estSeconds) && r.estSeconds > 0 ? r.estSeconds : NaN;
    const no = typeof r.no === "number" && Number.isFinite(r.no) && r.no > 0 ? r.no : i + 1;
    if (!narration || !imagePrompt || Number.isNaN(estSeconds)) {
      return err("Upstream", `Malformed scenes response from model: scene ${i + 1} is missing required fields`);
    }
    scenes.push({ no, narration, overlayText, imagePrompt, estSeconds });
  }
  return ok(scenes);
}

// Parse and validate finalize metadata JSON returned by the chat model
export function parseFinalizeResponse(
  raw: string,
): LayerResponse<{ title: string; description: string; tags: string[]; thumbText: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return err("Upstream", "Malformed metadata response from model: invalid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return err("Upstream", "Malformed metadata response from model: expected JSON object");
  }
  const record = parsed as Record<string, unknown>;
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

// Step 3: script generation -> S3
export async function buildScript(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ hook: string; body: string; bannedTopics: string[] }>> {
  const setting = await resolveStep(deps, input.channelId, "script");
  const factory = deps.providersFactory ?? createProviders;
  const providers = factory(setting.provider, process.env.OPENROUTER_API_KEY);
  const res = await providers.chat.complete({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    messages: buildScriptPrompt({ title: input.videoId, researchJson: "{}", minMinutes: 8, maxMinutes: 12, bannedTopics: [] }),
    json: true,
    params: setting.params,
  });
  const parsed = parseScriptResponse(res.data);
  if (!parsed.ok) return parsed;
  const { hook, body } = parsed.data;
  const key = `videos/${input.channelId}/${input.videoId}/script.json`;
  await putJson(deps.s3, deps.assetsBucket, key, { hook, body });
  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step: "script",
    key: "script",
    provider: setting.provider,
    model: setting.model,
    usd: res.usage.usd ?? 0,
    units: (res.usage.inputTokens ?? 0) + (res.usage.outputTokens ?? 0),
    extraSet: { expr: "scriptKey = :sk", values: { ":sk": key } },
  });
  return ok({ hook, body, bannedTopics: [] });
}

// Step 4: draft scenes for domain prompt assembly
export async function buildPlanScenesDraft(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ rawScenes: RawScene[]; basePrompt: string; motifSnippets: string[]; negativePrompt: string }>> {
  const setting = await resolveStep(deps, input.channelId, "scenes");
  const ch = (await deps.doc.send(new GetCommand({ TableName: deps.channelTable, Key: { owner: ctx.ownerId, id: input.channelId } }))).Item as
    | { bible?: { artStyle?: { basePrompt?: string; negativePrompt?: string }; motifs?: Array<{ promptSnippet?: string }> } }
    | undefined;
  const factory = deps.providersFactory ?? createProviders;
  const providers = factory(setting.provider, process.env.OPENROUTER_API_KEY);
  const res = await providers.chat.complete({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    messages: buildScenesPrompt({ scriptJson: "{}", basePrompt: ch?.bible?.artStyle?.basePrompt ?? "" }),
    json: true,
    params: setting.params,
  });
  const parsed = parseScenesResponse(res.data);
  if (!parsed.ok) return parsed;
  const rawScenes = parsed.data;
  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step: "scenes",
    key: "scenes",
    provider: setting.provider,
    model: setting.model,
    usd: res.usage.usd ?? 0,
    units: rawScenes.length,
  });

  return ok({
    rawScenes,
    basePrompt: ch?.bible?.artStyle?.basePrompt ?? "",
    motifSnippets: (ch?.bible?.motifs ?? []).map((m) => m.promptSnippet ?? "").filter(Boolean),
    negativePrompt: ch?.bible?.artStyle?.negativePrompt ?? "",
  });
}

// Persist planned scenes.json to S3
export async function buildSaveScenes(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; scenes: RawScene[] },
): Promise<LayerResponse<{ scenesKey: string }>> {
  const key = `videos/${input.channelId}/${input.videoId}/scenes.json`;
  await putJson(deps.s3, deps.assetsBucket, key, input.scenes);
  await deps.doc.send(
    new UpdateCommand({
      TableName: deps.videoTable,
      Key: { channelId: input.channelId, id: input.videoId },
      UpdateExpression: "SET scenesKey = :sk, sceneCount = :sc, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":sk": key, ":sc": input.scenes.length, ":now": Date.now() },
    }),
  );
  return ok({ scenesKey: key });
}

// Step 5: idempotently generate per-scene PNG and MP3 assets into S3 with bounded concurrency
export async function buildGenerateAssets(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ count: number }>> {
  const scenesKey = `videos/${input.channelId}/${input.videoId}/scenes.json`;
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, scenesKey);
  const imageSetting = await resolveStep(deps, input.channelId, "image");
  const voiceSetting = await resolveStep(deps, input.channelId, "voice");
  const factory = deps.providersFactory ?? createProviders;
  const imgProviders = factory(imageSetting.provider, process.env.OPENROUTER_API_KEY);
  const voiceProviders = factory(voiceSetting.provider, process.env.OPENROUTER_API_KEY);

  const errors = await runWithConcurrency(scenes, ASSET_GENERATION_CONCURRENCY, async (scene) => {
    const sceneId = String(scene.no);
    const imgKey = assetKey(input.videoId, sceneId, "image");
    const audioKey = assetKey(input.videoId, sceneId, "tts");

    if (!(await s3ObjectExists(deps.s3, deps.assetsBucket, imgKey))) {
      const img = await imgProviders.image.generate({
        model: imageSetting.model,
        fallbackModel: imageSetting.fallbackModel,
        prompt: scene.imagePrompt,
        size: "1280x720",
      });
      await deps.s3.send(
        new PutObjectCommand({
          Bucket: deps.assetsBucket,
          Key: imgKey,
          Body: img.data,
          ContentType: "image/png",
        }),
      );
      await recordStepCost(deps, {
        channelId: input.channelId,
        videoId: input.videoId,
        step: "image",
        key: imgKey,
        provider: imageSetting.provider,
        model: imageSetting.model,
        usd: img.usage.usd ?? 0,
        units: 1,
      });
    }

    if (!(await s3ObjectExists(deps.s3, deps.assetsBucket, audioKey))) {
      const audio = await voiceProviders.speech.synthesize({
        model: voiceSetting.model,
        fallbackModel: voiceSetting.fallbackModel,
        voice: "onyx",
        text: scene.narration,
      });
      await deps.s3.send(
        new PutObjectCommand({
          Bucket: deps.assetsBucket,
          Key: audioKey,
          Body: audio.data,
          ContentType: "audio/mpeg",
        }),
      );
      await recordStepCost(deps, {
        channelId: input.channelId,
        videoId: input.videoId,
        step: "voice",
        key: audioKey,
        provider: voiceSetting.provider,
        model: voiceSetting.model,
        usd: audio.usage.usd ?? 0,
        units: 1,
      });
    }
  });

  if (errors.length > 0) {
    const summary = errors
      .map(({ item, error }) => `scene ${item.no}: ${error instanceof Error ? error.message : "unknown error"}`)
      .join("; ");
    return err("Upstream", `Asset generation failed for ${errors.length} scene(s) (${summary})`);
  }

  return ok({ count: scenes.length });
}

// Step 6: generate YouTube metadata and thumbnail image
export async function buildFinalize(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ thumbKey: string }>> {
  const metaSetting = await resolveStep(deps, input.channelId, "metadata");
  const thumbSetting = await resolveStep(deps, input.channelId, "thumbnail");
  const factory = deps.providersFactory ?? createProviders;
  const metaProviders = factory(metaSetting.provider, process.env.OPENROUTER_API_KEY);
  const thumbProviders = factory(thumbSetting.provider, process.env.OPENROUTER_API_KEY);

  const metaRes = await metaProviders.chat.complete({
    model: metaSetting.model,
    fallbackModel: metaSetting.fallbackModel,
    messages: buildMetadataPrompt({ title: input.videoId, scriptSummary: "", chapters: [] }),
    json: true,
  });
  const parsed = parseFinalizeResponse(metaRes.data);
  if (!parsed.ok) return parsed;
  const thumb = await thumbProviders.image.generate({
    model: thumbSetting.model,
    fallbackModel: thumbSetting.fallbackModel,
    prompt: parsed.data.thumbText || parsed.data.title,
    size: "1280x720",
  });
  const thumbKey = `videos/${input.channelId}/${input.videoId}/thumb.png`;
  const videoKey = `videos/${input.channelId}/${input.videoId}/render/final.mp4`;
  await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: thumbKey, Body: thumb.data, ContentType: "image/png" }));

  const pkg: VideoPackage = {
    title: parsed.data.title,
    description: parsed.data.description,
    tags: parsed.data.tags,
    thumbKey,
    thumbText: parsed.data.thumbText,
    videoKey,
  };

  await recordStepCost(deps, {
    channelId: input.channelId,
    videoId: input.videoId,
    step: "finalize",
    key: "finalize",
    provider: metaSetting.provider,
    model: metaSetting.model,
    usd: (metaRes.usage.usd ?? 0) + (thumb.usage.usd ?? 0),
    units: 1,
  });
  // Alias #pkg safely with dedicated update to keep expression names clean
  await deps.doc.send(
    new UpdateCommand({
      TableName: deps.videoTable,
      Key: { channelId: input.channelId, id: input.videoId },
      UpdateExpression: "SET #pkg = :pkg",
      ExpressionAttributeNames: { "#pkg": "package" },
      ExpressionAttributeValues: { ":pkg": pkg },
    }),
  );
  return ok({ thumbKey });
}

// Step 7: load manifest inputs from scenes.json
export async function buildLoadManifestInputs(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
) {
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, `videos/${input.channelId}/${input.videoId}/scenes.json`);
  return ok({
    scenes: scenes.map((s) => ({
      no: s.no,
      imageKey: assetKey(input.videoId, String(s.no), "image"),
      audioKey: assetKey(input.videoId, String(s.no), "tts"),
      durationSec: s.estSeconds,
      overlayText: s.overlayText,
    })),
  });
}

// Persist manifest.json and durationSec
export async function buildSaveManifest(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; manifest: { totalDurationSec: number } },
): Promise<LayerResponse<{ manifestKey: string }>> {
  const key = `videos/${input.channelId}/${input.videoId}/manifest.json`;
  await putJson(deps.s3, deps.assetsBucket, key, input.manifest);
  await deps.doc.send(
    new UpdateCommand({
      TableName: deps.videoTable,
      Key: { channelId: input.channelId, id: input.videoId },
      UpdateExpression: "SET manifestKey = :mk, durationSec = :dur, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":mk": key, ":dur": input.manifest.totalDurationSec, ":now": Date.now() },
    }),
  );
  return ok({ manifestKey: key });
}

// Step 8a: create queued RenderJob item before Step Functions dispatches SQS waitForTaskToken message
export async function buildEnqueueRender(
  deps: Pick<BuildDeps, "doc" | "renderJobTable">,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ jobId: string; manifestKey: string }>> {
  if (!deps.renderJobTable) {
    return err("Upstream", "RENDER_JOB_TABLE_NAME is not configured");
  }
  const jobId = newId();
  const manifestKey = `videos/${input.channelId}/${input.videoId}/manifest.json`;
  const outputKey = `videos/${input.channelId}/${input.videoId}/render/final.mp4`;
  await deps.doc.send(
    new PutCommand({
      TableName: deps.renderJobTable,
      Item: {
        id: jobId,
        videoId: input.videoId,
        channelId: input.channelId,
        status: "queued",
        attempts: 0,
        manifestKey,
        outputKey,
        enqueuedAt: Date.now(),
      },
    }),
  );
  return ok({ jobId, manifestKey });
}

// Publish production event to EventBridge
export async function publishProductionEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: unknown,
): Promise<LayerResponse<{ published: boolean }>> {
  await events.send(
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
  return ok({ published: true });
}
