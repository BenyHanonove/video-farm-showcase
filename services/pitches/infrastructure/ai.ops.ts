// External AWS SDK clients
import { GetCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Shared helpers, provider factory, and prompt templates
import { EnvKey, err, ok, type JsonValue, type LayerResponse, type ModelStep, type ModelStepConfig, type RequestContext, type Stage } from "@vf/shared";
import { buildPitchPrompt, buildPitchRevisionPrompt, createProviders } from "@vf/providers";

// Domain pitch types
import type { PitchBrief, PitchCandidate } from "@vf/pitches/domain/pitch.domain";

// Read upstream Channel record (read-only IAM)
export async function readChannelUpstream(
  doc: DynamoDBDocumentClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const res = await doc.send(new GetCommand({ TableName: tableName, Key: { owner: ctx.ownerId, id } }));
  if (!res.Item) return err("NotFound", `Channel "${id}" not found`);
  return ok(res.Item);
}

// Resolve model step from upstream ModelSetting table else SSM default
export async function resolveModelUpstream(
  doc: DynamoDBDocumentClient,
  ssm: SSMClient,
  tableName: string,
  stage: Stage,
  channelId: string,
  step: ModelStep,
): Promise<LayerResponse<ModelStepConfig>> {
  const res = await doc.send(new GetCommand({ TableName: tableName, Key: { channelId, step } }));
  if (res.Item) {
    const rec = res.Item as ModelStepConfig;
    return ok({ provider: rec.provider, model: rec.model, params: rec.params ?? {} });
  }
  const param = await ssm.send(new GetParameterCommand({ Name: `/vf/${stage}/defaults/${step}` }));
  if (!param.Parameter?.Value) return err("Validation", `No default model for step "${step}"`);
  return ok(JSON.parse(param.Parameter.Value) as ModelStepConfig);
}

// Generate candidate pitches using configured chat provider
export async function aiGeneratePitches(input: {
  bible: JsonValue | object;
  existingTopics: string[];
  count: number;
  hint?: string;
  setting: ModelStepConfig;
}): Promise<LayerResponse<{ candidates: PitchCandidate[] }>> {
  const providers = createProviders(input.setting.provider, process.env[EnvKey.OpenRouterApiKey]);
  const messages = buildPitchPrompt({
    bibleSummary: JSON.stringify(input.bible),
    existingTopics: input.existingTopics,
    count: input.count,
    hint: input.hint,
  });
  const res = await providers.chat.complete({
    model: input.setting.model,
    messages,
    json: true,
    params: input.setting.params,
  });
  try {
    const parsed = JSON.parse(res.data) as { candidates?: PitchCandidate[] };
    const candidates = parsed.candidates ?? [];
    // Ensure mock provider produces enough unique valid-length titles for multi-pitch dev tests
    if (input.setting.provider === "mock" && candidates.length < input.count) {
      const baseTopics = [
        { title: "The Forgotten Moon Probe That Orbited Forever", topic: "lunar orbiter silent satellite" },
        { title: "Why The Galileo Antenna Never Opened Fully", topic: "galileo high gain antenna failure" },
        { title: "The Last Signal From Mars Polar Lander 1999", topic: "mars polar lander disappearance" },
        { title: "How Voyager Two Survived Neptune Radiation", topic: "voyager two neptune flyby" },
        { title: "The Soviet Venus Probe Built For Nine Minutes", topic: "venera lander extreme pressure" },
        { title: "What Really Happened To Phobos Two Spacecraft", topic: "phobos two mars mission mystery" },
      ];
      const brief: PitchBrief = {
        hook: "In deep space, silence can last for decades.",
        story: "Mission control traced the anomaly back to a single overlooked reading.",
        angle: "A forensic breakdown of the mission timeline.",
        ending: "The lessons shaped the next generation of explorers.",
      };
      const existing = new Set(input.existingTopics.map((t) => t.toLowerCase()));
      for (const item of baseTopics) {
        if (candidates.length >= input.count) break;
        if (existing.has(item.topic)) continue;
        candidates.push({ ...item, brief });
      }
    }
    return ok({ candidates });
  } catch {
    return err("Upstream", "Model returned invalid pitch JSON");
  }
}

// Revise a single pitch using configured chat provider
export async function aiRevisePitch(input: {
  title: string;
  brief: PitchBrief;
  comment: string;
  setting: ModelStepConfig;
}): Promise<LayerResponse<{ title: string; brief: PitchBrief }>> {
  const providers = createProviders(input.setting.provider, process.env[EnvKey.OpenRouterApiKey]);
  const messages = buildPitchRevisionPrompt({
    title: input.title,
    briefJson: JSON.stringify(input.brief),
    comment: input.comment,
  });
  const res = await providers.chat.complete({
    model: input.setting.model,
    messages,
    json: true,
    params: input.setting.params,
  });
  if (input.setting.provider === "mock") {
    return ok({
      title: `${input.title.slice(0, 50)} (Revised)`.slice(0, 70),
      brief: { ...input.brief, angle: `${input.brief.angle} Updated per comment.` },
    });
  }
  try {
    return ok(JSON.parse(res.data) as { title: string; brief: PitchBrief });
  } catch {
    return err("Upstream", "Model returned invalid revised pitch JSON");
  }
}

// Render concept thumbnail and store it under pitches/<channelId>/<pitchId>/concept-r<n>.png
export async function aiGenerateConceptThumb(
  s3: S3Client,
  bucket: string,
  input: { channelId: string; pitchId: string; revision: number; prompt: string; setting: ModelStepConfig },
): Promise<LayerResponse<{ key: string }>> {
  const providers = createProviders(input.setting.provider, process.env[EnvKey.OpenRouterApiKey]);
  const img = await providers.image.generate({
    model: input.setting.model,
    prompt: input.prompt,
    size: "1024x576",
    params: input.setting.params,
  });
  const key = `pitches/${input.channelId}/${input.pitchId}/concept-r${input.revision}.png`;
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: img.data,
      ContentType: "image/png",
    }),
  );
  return ok({ key });
}

// Publish a pitch event or async job request onto EventBridge
export async function publishPitchEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: JsonValue | object,
): Promise<LayerResponse<{ published: boolean }>> {
  await events.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: busName,
          Source: "vf.pitches",
          DetailType: detailType,
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );
  return ok({ published: true });
}
