// Shared helpers and prompt templates
import { err, ok, type LayerResponse, type ModelStepConfig, type RequestContext, type Visuals } from "@vf/shared";
import { buildSceneVisualsPrompt, TRUNCATED_REPLY_MESSAGE, type ProviderResult } from "@vf/providers";

// Domain rules and keys
import { draftKey, workKey } from "@vf/production/domain/keys.domain";
import { parseMotion } from "@vf/production/domain/motion.domain";
import { sameWords, splitNarration, WORDS_PER_SECOND } from "@vf/production/domain/narration.domain";
import { spokenText, type SavedScript } from "@vf/production/domain/scriptEdit.domain";
import { limitPauses } from "@vf/production/domain/sound.domain";
import { countWords, usageUsd, type RawScene, type SceneVisual } from "@vf/production/domain/video.domain";

// Shared build-step helpers
import {
  askAgainOnce,
  assertWithinCap,
  getJson,
  instructionsFor,
  loadChannelAndPitch,
  loadRebuildFeedback,
  parseObject,
  prepareStep,
  putJson,
  readResearchNotes,
  recordStepCost,
  rejectReply,
  resolveArtStyle,
  s3ObjectExists,
  toNumber,
  type BuildDeps,
} from "@vf/production/infrastructure/build/build.ops";

// A scene of one chapter; numbers are given when all chapters are joined
type ChapterScene = Omit<RawScene, "no" | "chapter" | "revision">;
type Video = { channelId: string; videoId: string };
type PlanResult =
  | { pending: true }
  // `kept` scenes are already saved with the owner's edits and must stay as they are
  | { pending: false; rawScenes: RawScene[]; basePrompt: string; negativePrompt: string; maxSecondsPerImage?: number; kept?: true };

// Match the pictures to the segments by their number; a segment without a picture makes the reply unusable
function parseVisuals(raw: string, segments: string[]): LayerResponse<ChapterScene[]> {
  const items = parseObject(raw)?.scenes;
  const unusable = (why: string) => err("Upstream", `Malformed scenes response from model: ${why}`);
  if (!Array.isArray(items)) return unusable("expected a scenes array");
  const scenes: ChapterScene[] = [];
  for (const [index, speech] of segments.entries()) {
    const no = index + 1;
    const item = items.find((i) => !!i && typeof i === "object" && !Array.isArray(i) && toNumber(i.no) === no);
    if (!item || typeof item !== "object" || Array.isArray(item)) return unusable(`segment ${no} has no picture`);
    const visualPrompt = typeof item.visualPrompt === "string" ? item.visualPrompt.trim() : "";
    if (!visualPrompt) return unusable(`segment ${no} has no visualPrompt`);
    const visual: SceneVisual = item.visual === "video" ? "video" : "image";
    const motion = parseMotion(item.motion);
    scenes.push({
      ...(motion ? { motion } : {}),
      ...(item.pause === true ? { pause: true as const } : {}),
      speech,
      overlayText: typeof item.overlayText === "string" ? item.overlayText : "",
      visual,
      visualPrompt,
      estSeconds: Math.round(countWords(speech) / WORDS_PER_SECOND),
    });
  }
  return ok(scenes);
}

// Save the pictures of one chapter, then book their cost; pictures planned again keep the cost of the first ones
async function saveChapter(
  deps: BuildDeps,
  video: Video,
  key: string,
  costKey: string,
  scenes: ChapterScene[],
  setting: ModelStepConfig,
  reply: ProviderResult<string>,
): Promise<void> {
  const again = await s3ObjectExists(deps.s3, deps.assetsBucket, key);
  await putJson(deps.s3, deps.assetsBucket, key, { scenes });
  await recordStepCost(deps, {
    ...video,
    step: "scenes",
    key: again ? `${costKey}-${Date.now()}` : costKey,
    provider: setting.provider,
    model: setting.model,
    ...usageUsd(reply.usage, "chat"),
    units: scenes.length,
  });
}

// Step 4: describe the pictures one chapter per invocation; every finished chapter is saved, so a retry never pays twice
export async function buildPlanScenesDraft(
  deps: BuildDeps,
  input: { channelId: string; videoId: string; visuals?: Visuals; attempt?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PlanResult>> {
  const prep = await prepareStep(deps, input.channelId, "scenes");
  if (!prep.ok) return prep;
  const { setting, providers } = prep.data;
  const video: Video = { channelId: input.channelId, videoId: input.videoId };
  const loaded = await loadChannelAndPitch(deps, input, ctx);
  if (!loaded.ok) return loaded;
  const bible = loaded.data.channel.bible;
  const { maxSecondsPerImage } = loaded.data.pitch;
  const maxWords = maxSecondsPerImage && Math.floor(maxSecondsPerImage * WORDS_PER_SECOND);
  // A rebuild comment rewrites the script, so its pictures are planned again
  const feedback = await loadRebuildFeedback(deps, input);
  if (!feedback.ok) return feedback;
  const revision = feedback.data.length;

  const script = await getJson<SavedScript>(
    deps.s3,
    deps.assetsBucket,
    workKey(input.channelId, input.videoId, "script.json"),
  );
  const whole = `${script.hook} ${script.body}`;
  const chapters = script.chapters?.length ? script.chapters.map((c) => c.text) : [whole];
  if (script.edited && script.revision === revision) {
    const scenesKey = workKey(input.channelId, input.videoId, "scenes.json");
    const kept = (await s3ObjectExists(deps.s3, deps.assetsBucket, scenesKey))
      ? await getJson<RawScene[]>(deps.s3, deps.assetsBucket, scenesKey)
      : [];
    if (sameWords(spokenText(kept), whole)) {
      return ok<PlanResult>({ pending: false, rawScenes: kept, basePrompt: "", negativePrompt: "", kept: true });
    }
  }
  // The scene budget belongs to the whole script as written, not as planned
  const totalWords = countWords(whole);

  const style = await resolveArtStyle(deps, loaded.data.channel, ctx.ownerId);
  if (!style.ok) return style;
  const { basePrompt, negativePrompt } = style.data;
  const scenes: RawScene[] = [];
  for (const [index, text] of chapters.entries()) {
    const chapter = index + 1;
    const key = draftKey(input.channelId, input.videoId, revision, `scenes-${chapter}`);
    const saved = (await s3ObjectExists(deps.s3, deps.assetsBucket, key))
      ? await getJson<{ scenes: ChapterScene[] }>(deps.s3, deps.assetsBucket, key)
      : null;
    // A chapter written again since then needs new pictures
    if (saved && sameWords(saved.scenes.map((s) => s.speech).join(" "), text)) {
      for (const scene of saved.scenes) scenes.push({ ...scene, no: scenes.length + 1, chapter, revision });
      continue;
    }
    const cap = await assertWithinCap(deps, input.channelId, input.videoId);
    if (!cap.ok) return cap;
    const segments = splitNarration(text, totalWords, maxWords);
    // Research gives the illustrator the real look of things; a build without it still plans its scenes
    const researchNotes = await readResearchNotes(deps, input).catch(() => "");
    const reply = await providers.chat.complete({
      model: setting.model,
      fallbackModel: setting.fallbackModel,
      task: "scenes",
      messages: buildSceneVisualsPrompt({
        segments,
        basePrompt,
        bannedTopics: bible?.bannedTopics ?? [],
        feedback: feedback.data,
        visuals: input.visuals,
        motifs: (bible?.motifs ?? []).map((m) => m.promptSnippet ?? "").filter(Boolean),
        researchNotes,
        previousVisual: scenes[scenes.length - 1]?.visualPrompt,
        tone: bible?.tone,
        audience: bible?.audience,
        instructions: await instructionsFor(deps, "scenes"),
      }),
      json: true,
      params: setting.params,
    });
    const parsed = reply.truncated ? err("Upstream", TRUNCATED_REPLY_MESSAGE) : parseVisuals(reply.data, segments);
    if (!parsed.ok) {
      const rejected = await rejectReply(deps, video, "scenes", setting, reply, parsed);
      return askAgainOnce(deps, { partKey: key, attempt: input.attempt }, rejected);
    }
    await saveChapter(deps, video, key, `scenes-r${revision}-${chapter}`, parsed.data, setting, reply);
    return ok<PlanResult>({ pending: true });
  }

  return ok<PlanResult>({
    pending: false,
    // Limited over the whole video, so the plan, the manifest and the chapter times all agree
    rawScenes: limitPauses(scenes),
    basePrompt,
    negativePrompt,
    ...(maxSecondsPerImage ? { maxSecondsPerImage } : {}),
  });
}
