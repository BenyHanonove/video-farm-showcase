// Shared chat contract and response helpers
import {
  err,
  newId,
  ok,
  parseChatTurn,
  type ChatMessageRecord,
  type ChatTurn,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Runtime write model, S3 command and prompts
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoReadModel, DynamoWriteModel } from "@vf/runtime";
import { buildChatPrompt, buildThumbnailPrompt, imageContentType, TRUNCATED_REPLY_MESSAGE } from "@vf/providers";

// Domain rules, record schema and keys
import { chatThumbKey, workKey } from "@vf/production/domain/keys.domain";
import { VideoTableSchema } from "@vf/production/domain/production.contract";
import { usageUsd, type CostEntry } from "@vf/production/domain/video.domain";

// Shared build-step helpers
import {
  assertWithinCap,
  getJson,
  instructionsFor,
  loadChannelAndPitch,
  prepareStep,
  readResearchNotes,
  resolveArtStyle,
  s3ObjectExists,
  type BuildDeps,
} from "@vf/production/infrastructure/build/build.ops";

type Video = { channelId: string; videoId: string };

// Book a chat call on the video; its timestamp and steps stay, so open editors do not conflict
async function recordChatCost(deps: BuildDeps, video: Video, entry: CostEntry & { key: string }): Promise<void> {
  const res = await new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema).update(
    { channelId: video.channelId, id: video.videoId },
    {
      UpdateExpression: "SET costs.#k = :entry",
      ExpressionAttributeNames: { "#k": entry.key },
      ExpressionAttributeValues: { ":entry": entry },
    },
  );
  if (!res.ok) throw new Error(res.error.message);
}

// Answer one chat message with a single model call, billed also when its reply is unreadable
export async function answerVideoChat(
  deps: BuildDeps,
  input: Video & {
    turnId: string;
    subject: string;
    state: string;
    fields: Array<{ name: string; description: string }>;
    messages: ChatMessageRecord[];
  },
  ctx: RequestContext,
): Promise<LayerResponse<ChatTurn>> {
  const prep = await prepareStep(deps, input.channelId, "revision");
  if (!prep.ok) return prep;
  const { setting, providers } = prep.data;
  const cap = await assertWithinCap(deps, input.channelId, input.videoId);
  if (!cap.ok) return cap;
  const loaded = await loadChannelAndPitch(deps, input, ctx);
  if (!loaded.ok) return loaded;
  // The research expires; an answer without it is still useful
  const researchNotes = await readResearchNotes(deps, input).catch(() => undefined);

  const { subject, state, fields, messages } = input;
  const reply = await providers.chat.complete({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    task: "chat",
    messages: buildChatPrompt({
      subject,
      state,
      background: JSON.stringify({ channelBible: loaded.data.channel.bible, researchNotes }),
      fields,
      messages,
      instructions: await instructionsFor(deps, "chat"),
    }),
    json: true,
    params: setting.params,
  });
  await recordChatCost(deps, input, {
    step: "chat",
    key: `chat-${input.turnId}`,
    provider: setting.provider,
    model: setting.model,
    ...usageUsd(reply.usage, "chat"),
    units: (reply.usage.inputTokens ?? 0) + (reply.usage.outputTokens ?? 0),
  });
  return reply.truncated ? err("Upstream", TRUNCATED_REPLY_MESSAGE) : parseChatTurn(reply.data);
}

// Draw a new thumbnail with the owner's note under its own key; the old picture stays for undo
export async function buildChatThumbnail(
  deps: BuildDeps,
  input: Video & { note: string; runId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ thumbKey: string }>> {
  const { channelId, videoId, note, runId } = input;
  const key = { channelId, id: videoId };
  const video = await new DynamoReadModel(deps.doc, deps.videoTable, VideoTableSchema).get(key);
  if (!video.ok) return video;
  const pkg = video.data?.package;
  if (!pkg) return err("Conflict", "Video has no package yet");
  // A repeated job finds its picture in place
  if (pkg.thumbNote === note) return ok({ thumbKey: pkg.thumbKey });

  const prep = await prepareStep(deps, channelId, "thumbnail");
  if (!prep.ok) return prep;
  const { setting, providers } = prep.data;
  const cap = await assertWithinCap(deps, channelId, videoId);
  if (!cap.ok) return cap;
  const loaded = await loadChannelAndPitch(deps, input, ctx);
  if (!loaded.ok) return loaded;
  const style = await resolveArtStyle(deps, loaded.data.channel, ctx.ownerId);
  if (!style.ok) return style;
  const scriptKey = workKey(channelId, videoId, "script.json");
  const script = (await s3ObjectExists(deps.s3, deps.assetsBucket, scriptKey))
    ? await getJson<{ hook: string }>(deps.s3, deps.assetsBucket, scriptKey)
    : null;

  const picture = await providers.image.generate({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    prompt: buildThumbnailPrompt({ basePrompt: style.data.basePrompt, hook: script?.hook ?? pkg.title, words: pkg.thumbText, note }),
    size: "1280x720",
  });
  const pictureId = newId();
  await recordChatCost(deps, input, {
    step: "thumbnail",
    key: `thumbnail-${pictureId}`,
    provider: setting.provider,
    model: setting.model,
    ...usageUsd(picture.usage, "image"),
    units: 1,
  });
  const thumbKey = chatThumbKey(channelId, videoId, pictureId);
  await deps.s3.send(new PutObjectCommand({ Bucket: deps.assetsBucket, Key: thumbKey, Body: picture.data, ContentType: imageContentType(picture.data) }));
  const saved = await new DynamoWriteModel(deps.doc, deps.videoTable, VideoTableSchema).update(key, {
    // A run that was given up, or a package made in the meantime, wins
    ConditionExpression: "thumbRun.id = :run AND #pkg.thumbKey = :oldKey",
    UpdateExpression: "SET #pkg.thumbKey = :key, #pkg.thumbNote = :note, thumbHistory = list_append(if_not_exists(thumbHistory, :none), :old)",
    ExpressionAttributeNames: { "#pkg": "package" },
    ExpressionAttributeValues: {
      ":run": runId,
      ":oldKey": pkg.thumbKey,
      ":key": thumbKey,
      ":note": note,
      ":none": [],
      ":old": [{ thumbKey: pkg.thumbKey, ...(pkg.thumbNote ? { thumbNote: pkg.thumbNote } : {}) }],
    },
  });
  return saved.ok ? ok({ thumbKey }) : saved;
}
