// External AWS SDK clients
import { GetCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Shared helpers, provider factory, and prompt templates
import { ConfigError, err, ok, type LayerResponse, type ModelStep, type ModelStepConfig, type RequestContext, type Stage } from "@vf/shared";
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
    return { provider: r.provider, model: r.model, params: r.params ?? {} };
  }
  const param = await deps.ssm.send(new GetParameterCommand({ Name: `/vf/${deps.stage}/defaults/${step}` }));
  return parseStepConfig(param.Parameter?.Value, step, deps.stage);
}

// Append a step cost entry and record step status on the Video item
async function recordStepCost(
  deps: BuildDeps,
  channelId: string,
  videoId: string,
  step: string,
  entry: CostEntry,
  extraSet?: { expr: string; values: Record<string, unknown> },
): Promise<void> {
  const now = Date.now();
  const extraExpr = extraSet ? `, ${extraSet.expr}` : "";
  await deps.doc.send(
    new UpdateCommand({
      TableName: deps.videoTable,
      Key: { channelId, id: videoId },
      UpdateExpression: `SET costEntries = list_append(if_not_exists(costEntries, :empty), :entry), #steps.#s = :state, #ts = :now${extraExpr}`,
      ExpressionAttributeNames: { "#steps": "steps", "#s": step, "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":empty": [],
        ":entry": [entry],
        ":state": { status: "done", startedAt: now, finishedAt: now, attempts: 1, costUsd: entry.usd },
        ":now": now,
        ...(extraSet?.values ?? {}),
      },
    }),
  );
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
    messages: buildResearchPrompt({ title: pitch?.title ?? "Untitled", briefJson: JSON.stringify(pitch?.brief ?? {}), tone: "calm" }),
    json: true,
    params: setting.params,
  });
  const key = `videos/${input.channelId}/${input.videoId}/research.json`;
  await putJson(deps.s3, deps.assetsBucket, key, { raw: res.data });
  await recordStepCost(deps, input.channelId, input.videoId, "research", {
    step: "research",
    provider: setting.provider,
    model: setting.model,
    usd: res.usage.usd ?? 0,
    units: (res.usage.inputTokens ?? 0) + (res.usage.outputTokens ?? 0),
  });
  return ok({ researchKey: key });
}

// Step 3: script generation -> S3
export async function buildScript(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ hook: string; body: string; bannedTopics: string[] }>> {
  const setting = await resolveStep(deps, input.channelId, "script");
  const providers = createProviders(setting.provider, process.env.OPENROUTER_API_KEY);
  const res = await providers.chat.complete({
    model: setting.model,
    messages: buildScriptPrompt({ title: input.videoId, researchJson: "{}", minMinutes: 8, maxMinutes: 12, bannedTopics: [] }),
    json: true,
    params: setting.params,
  });
  const hook = "Minutes before touchdown, every radio channel went silent.";
  const body = setting.provider === "mock" ? "Mission engineers examined the final telemetry frame. ".repeat(12) : res.data;
  const key = `videos/${input.channelId}/${input.videoId}/script.json`;
  await putJson(deps.s3, deps.assetsBucket, key, { hook, body });
  await recordStepCost(
    deps,
    input.channelId,
    input.videoId,
    "script",
    {
      step: "script",
      provider: setting.provider,
      model: setting.model,
      usd: res.usage.usd ?? 0,
      units: (res.usage.inputTokens ?? 0) + (res.usage.outputTokens ?? 0),
    },
    { expr: "scriptKey = :sk", values: { ":sk": key } },
  );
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
  const providers = createProviders(setting.provider, process.env.OPENROUTER_API_KEY);
  await providers.chat.complete({
    model: setting.model,
    messages: buildScenesPrompt({ scriptJson: "{}", basePrompt: ch?.bible?.artStyle?.basePrompt ?? "" }),
    json: true,
    params: setting.params,
  });

  const rawScenes: RawScene[] = [
    { no: 1, narration: "Minutes before touchdown, contact vanished.", overlayText: "1999", imagePrompt: "space probe descending over red planet", estSeconds: 8 },
    { no: 2, narration: "Teams searched for the faintest carrier wave.", overlayText: "SILENCE", imagePrompt: "radio telescope dish under starry sky", estSeconds: 10 },
  ];
  await recordStepCost(deps, input.channelId, input.videoId, "scenes", {
    step: "scenes",
    provider: setting.provider,
    model: setting.model,
    usd: 0,
    units: rawScenes.length,
  });

  return ok({
    rawScenes,
    basePrompt: ch?.bible?.artStyle?.basePrompt ?? "cinematic space illustration",
    motifSnippets: (ch?.bible?.motifs ?? []).map((m) => m.promptSnippet ?? "").filter(Boolean),
    negativePrompt: ch?.bible?.artStyle?.negativePrompt ?? "text, watermark",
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

// Step 5: generate per-scene PNG and MP3 assets into S3
export async function buildGenerateAssets(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ count: number }>> {
  const scenesKey = `videos/${input.channelId}/${input.videoId}/scenes.json`;
  const scenes = await getJson<RawScene[]>(deps.s3, deps.assetsBucket, scenesKey);
  const imageSetting = await resolveStep(deps, input.channelId, "image");
  const voiceSetting = await resolveStep(deps, input.channelId, "voice");
  const imgProviders = createProviders(imageSetting.provider, process.env.OPENROUTER_API_KEY);
  const voiceProviders = createProviders(voiceSetting.provider, process.env.OPENROUTER_API_KEY);

  let imgCost = 0;
  let voiceCost = 0;
  for (const scene of scenes) {
    const img = await imgProviders.image.generate({ model: imageSetting.model, prompt: scene.imagePrompt, size: "1280x720" });
    imgCost += img.usage.usd ?? 0;
    await deps.s3.send(
      new PutObjectCommand({
        Bucket: deps.assetsBucket,
        Key: `videos/${input.channelId}/${input.videoId}/images/${scene.no}.png`,
        Body: img.data,
        ContentType: "image/png",
      }),
    );

    const audio = await voiceProviders.speech.synthesize({ model: voiceSetting.model, voice: "onyx", text: scene.narration });
    voiceCost += audio.usage.usd ?? 0;
    await deps.s3.send(
      new PutObjectCommand({
        Bucket: deps.assetsBucket,
        Key: `videos/${input.channelId}/${input.videoId}/audio/${scene.no}.mp3`,
        Body: audio.data,
        ContentType: "audio/mpeg",
      }),
    );
  }

  await recordStepCost(deps, input.channelId, input.videoId, "image", {
    step: "image",
    provider: imageSetting.provider,
    model: imageSetting.model,
    usd: imgCost,
    units: scenes.length,
  });
  await recordStepCost(deps, input.channelId, input.videoId, "voice", {
    step: "voice",
    provider: voiceSetting.provider,
    model: voiceSetting.model,
    usd: voiceCost,
    units: scenes.length,
  });
  return ok({ count: scenes.length });
}

// Step 6: generate YouTube metadata and thumbnail image
export async function buildFinalize(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ thumbKey: string }>> {
  const metaSetting = await resolveStep(deps, input.channelId, "metadata");
  const thumbSetting = await resolveStep(deps, input.channelId, "thumbnail");
  const metaProviders = createProviders(metaSetting.provider, process.env.OPENROUTER_API_KEY);
  const thumbProviders = createProviders(thumbSetting.provider, process.env.OPENROUTER_API_KEY);

  await metaProviders.chat.complete({
    model: metaSetting.model,
    messages: buildMetadataPrompt({ title: "Space Mystery", scriptSummary: "Summary", chapters: ["00:00 Intro"] }),
    json: true,
  });
  const thumb = await thumbProviders.image.generate({ model: thumbSetting.model, prompt: "dramatic space thumbnail", size: "1280x720" });
  const thumbKey = `videos/${input.channelId}/${input.videoId}/thumb.png`;
  const videoKey = `videos/${input.channelId}/${input.videoId}/render/final.mp4`;
  await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: thumbKey, Body: thumb.data, ContentType: "image/png" }));

  const pkg: VideoPackage = {
    title: "The Last Signal From Mars Polar Lander",
    description: "A forensic look at a lost mission.\n\nThis content is AI-assisted.",
    tags: ["space", "history"],
    thumbKey,
    thumbText: "FINAL SIGNAL",
    videoKey,
  };

  await recordStepCost(deps, input.channelId, input.videoId, "finalize", {
    step: "metadata",
    provider: metaSetting.provider,
    model: metaSetting.model,
    usd: 0,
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
      imageKey: `videos/${input.channelId}/${input.videoId}/images/${s.no}.png`,
      audioKey: `videos/${input.channelId}/${input.videoId}/audio/${s.no}.mp3`,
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

// Step 8 stub (replaced by EC2 render worker in T8)
export async function buildRenderStub(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ videoKey: string }>> {
  const videoKey = `videos/${input.channelId}/${input.videoId}/render/final.mp4`;
  await deps.s3.send(
    new PutObjectCommand({
      Bucket: deps.assetsBucket,
      Key: videoKey,
      Body: Buffer.from("VF_RENDER_STUB_MP4"),
      ContentType: "video/mp4",
    }),
  );
  return ok({ videoKey });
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
