// Shared helpers, model types and prompt templates
import {
  err,
  logger,
  ok,
  type JsonValue,
  type LayerResponse,
  type ModelStep,
  type ModelStepConfig,
  type RequestContext,
} from "@vf/shared";
import { DynamoWriteModel } from "@vf/runtime";
import {
  buildChapterPrompt,
  buildOutlinePrompt,
  buildReviewPrompt,
  TRUNCATED_REPLY_MESSAGE,
  type ChatMessage,
  type ProviderBundle,
  type ProviderResult,
} from "@vf/providers";

// Domain rules, record schema and keys
import { draftKey, workKey } from "@vf/videos/domain/keys.domain";
import { chapterPlan, splitHook } from "@vf/videos/domain/narration.domain";
import { VideoTableSchema } from "@vf/videos/domain/videos.contract";
import type { SavedScript } from "@vf/videos/domain/scriptEdit.domain";
import { countWords, mentionedTopics, MIN_HOOK_CHARS, usageUsd } from "@vf/videos/domain/video.domain";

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
  requestedLength,
  s3ObjectExists,
  toNumber,
  type BuildDeps,
  type VideoLength,
} from "@vf/videos/infrastructure/build/build.ops";

// Words of the previous chapter the next one continues from
const PREVIOUS_END_WORDS = 60;
// A chapter outside these shares of its target length is unusable
const MIN_CHAPTER_SHARE = 0.6;
const MAX_CHAPTER_SHARE = 1.4;
// The asked length stays this far inside the accepted range, because a model only comes near it
const ASK_MARGIN = 0.1;

// `length` is the video length the draft was planned for
type Outline = { promise: string; chapters: Array<{ title: string } & Record<string, JsonValue>>; length?: VideoLength };
// `skipped` says why the editor's rewrite was given up and the draft kept
type Chapter = { text: string; skipped?: string };
type Weak = { chapter: number; notes: string };
type Review = { weak: Weak[]; skipped?: string };
type Model = { setting: ModelStepConfig; providers: ProviderBundle };
type Video = { channelId: string; videoId: string };
// What one chapter must satisfy so that the joined script passes validateScript
type ChapterRules = { minWords: number; maxWords: number; bannedTopics: string[]; opensVideo: boolean };
type ScriptResult =
  | { pending: true }
  // An `edited` script is the owner's own and is not judged again
  | { pending: false; hook: string; body: string; bannedTopics: string[]; minWords: number; maxWords: number; edited?: true };

// One writing run of one video: the parts of a revision live under the same prefix
interface Run {
  deps: BuildDeps;
  video: Video;
  revision: number;
  attempt?: number;
}

const PENDING = ok<ScriptResult>({ pending: true });

const partKey = (run: Run, name: string) => draftKey(run.video.channelId, run.video.videoId, run.revision, name);
const hasPart = (run: Run, name: string) => s3ObjectExists(run.deps.s3, run.deps.assetsBucket, partKey(run, name));
const readPart = <T>(run: Run, name: string) => getJson<T>(run.deps.s3, run.deps.assetsBucket, partKey(run, name));
const writePart = (run: Run, name: string, data: object) => putJson(run.deps.s3, run.deps.assetsBucket, partKey(run, name), data);

const unusable = (what: string) => err("Upstream", `Malformed ${what} response from model`);

// Every text value inside a parsed reply
function textsOf(value: JsonValue | undefined): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(textsOf) : [];
}

// The outline must name its chapters; a real model may miss the planned count by one and must keep off banned topics
function parseOutline(raw: string, planned: number, mock: boolean, bannedTopics: string[]): LayerResponse<Outline> {
  const record = parseObject(raw);
  const chapters = record?.chapters;
  if (!record || !Array.isArray(chapters) || chapters.length < 2) return unusable("outline");
  if (!mock && Math.abs(chapters.length - planned) > 1) return unusable("outline");
  const titled = chapters.every(
    (c) => !!c && typeof c === "object" && !Array.isArray(c) && typeof c.title === "string" && c.title.trim() !== "",
  );
  if (!titled) return unusable("outline");
  // The separator stops a phrase from matching across two values
  const banned = mock ? undefined : mentionedTopics(textsOf(record).join(" | "), bannedTopics)[0];
  if (banned) return err("Upstream", `Outline mentions a banned topic "${banned}"`);
  return ok({ promise: typeof record.promise === "string" ? record.promise : "", chapters: chapters as Outline["chapters"] });
}

// Take topics banned after the outline was saved out of it, so that no chapter is asked to tell them
function withoutTopics(outline: Outline, topics: string[]): Outline {
  const clean = (text: string) => (mentionedTopics(text, topics).length ? "" : text);
  const cleanValue = (value: JsonValue): JsonValue => {
    if (typeof value === "string") return clean(value);
    return Array.isArray(value) ? value.filter((v) => typeof v !== "string" || clean(v)) : value;
  };
  return {
    promise: clean(outline.promise),
    chapters: outline.chapters.map((c) => ({
      ...Object.fromEntries(Object.entries(c).map(([key, value]) => [key, cleanValue(value)])),
      title: clean(c.title),
    })),
  };
}

// Narration of one chapter
function parseChapter(raw: string, rules: ChapterRules | null): LayerResponse<Chapter> {
  const value = parseObject(raw)?.text;
  const text = typeof value === "string" ? value.trim() : "";
  return text ? checkChapter(text, rules) : unusable("chapter");
}

// Judge a new or saved chapter; no rules means the mock provider, whose placeholders are not judged
function checkChapter(text: string, rules: ChapterRules | null): LayerResponse<Chapter> {
  if (!rules) return ok({ text });
  const words = countWords(text);
  if (words < rules.minWords || words > rules.maxWords) {
    return err("Upstream", `Chapter has ${words} words; expected ${rules.minWords}-${rules.maxWords}`);
  }
  const banned = mentionedTopics(text, rules.bannedTopics)[0];
  if (banned) return err("Upstream", `Chapter mentions a banned topic "${banned}"`);
  if (rules.opensVideo && splitHook(text).hook.length < MIN_HOOK_CHARS) {
    return err("Upstream", "Chapter opens with a hook that is too short");
  }
  return ok({ text });
}

// Weak chapters the editor named, without repeats or numbers that do not exist, at most half of all rounded up
function parseReview(raw: string, count: number): LayerResponse<Review> {
  const items = parseObject(raw)?.weak;
  if (!Array.isArray(items)) return unusable("review");
  const weak = new Map<number, string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const { notes } = item;
    const chapter = toNumber(item.chapter);
    if (!Number.isInteger(chapter) || chapter < 1 || chapter > count) continue;
    if (typeof notes === "string" && notes.trim() !== "") weak.set(chapter, notes.trim());
  }
  // The editor's first picks are kept, then put in chapter order so each rewrite can follow the one before
  const kept = [...weak].slice(0, Math.ceil(count / 2)).map(([chapter, notes]) => ({ chapter, notes }));
  return ok({ weak: kept.sort((a, b) => a.chapter - b.chapter) });
}

// One model call; an unusable reply is billed here, a usable one by savePart.
// An optional call (editor work) turns a provider failure into an error result instead of failing the build.
async function askModel<T>(
  run: Run,
  model: Model,
  task: "outline" | "chapter" | "review",
  messages: ChatMessage[],
  parse: (raw: string) => LayerResponse<T>,
  optional = false,
): Promise<LayerResponse<{ value: T; reply: ProviderResult<string> }>> {
  const sent = await model.providers.chat
    .complete({
      model: model.setting.model,
      fallbackModel: model.setting.fallbackModel,
      task,
      messages,
      json: true,
      params: model.setting.params,
    })
    .then(
      (reply) => ok(reply),
      (error: Error) => {
        if (!optional) throw error;
        return err("Upstream", error.message);
      },
    );
  if (!sent.ok) return sent;
  const reply = sent.data;
  const parsed = reply.truncated ? err("Upstream", TRUNCATED_REPLY_MESSAGE) : parse(reply.data);
  if (!parsed.ok) return rejectReply(run.deps, run.video, "script", model.setting, reply, parsed);
  return ok({ value: parsed.data, reply });
}

// Text of a saved part, unless the rules changed since and it no longer passes
async function savedText(run: Run, name: string, rules: ChapterRules | null): Promise<string | undefined> {
  if (!(await hasPart(run, name))) return undefined;
  const { text } = await readPart<Chapter>(run, name);
  return checkChapter(text, rules).ok ? text : undefined;
}

// Save one part, then book its cost; a part written again keeps the cost of its first version
async function savePart(
  run: Run,
  name: string,
  value: object,
  setting: ModelStepConfig,
  reply: ProviderResult<string>,
): Promise<void> {
  const again = await hasPart(run, name);
  await writePart(run, name, value);
  await recordStepCost(run.deps, {
    ...run.video,
    step: "script",
    key: `script-r${run.revision}-${name}${again ? `-${Date.now()}` : ""}`,
    provider: setting.provider,
    model: setting.model,
    ...usageUsd(reply.usage, "chat"),
    units: (reply.usage.inputTokens ?? 0) + (reply.usage.outputTokens ?? 0),
  });
}

// The editor model; any reason it cannot be had is a reason to skip the editor, never to fail the build
async function prepareEditor(run: Run, step: ModelStep, ctx: RequestContext): Promise<LayerResponse<Model>> {
  return prepareStep(run.deps, run.video.channelId, step, { ctx }).catch((error: Error) => {
    if (error.name !== "ParameterNotFound") throw error;
    return err("Upstream", `No model is set for step "${step}"`);
  });
}

// A required part whose reply was unusable (and billed) is asked for once more on the next invocation
const askAgain = (run: Run, name: string, failure: LayerResponse<never>): Promise<LayerResponse<ScriptResult>> =>
  askAgainOnce(run.deps, { partKey: partKey(run, name), attempt: run.attempt }, failure);

// Editor work that failed keeps the draft, saved under the part so it is not paid for again
async function skipPart(run: Run, name: string, value: object, reason: string): Promise<void> {
  logger.warn("Script editor skipped; the draft is kept", { videoId: run.video.videoId, part: name, reason });
  await writePart(run, name, { ...value, skipped: reason });
}

function lastWords(text: string): string {
  return text.split(/\s+/).slice(-PREVIOUS_END_WORDS).join(" ");
}

// Join the final chapters into script.json and point the video at it
async function assemble(run: Run, chapters: Array<{ title: string; text: string }>): Promise<{ hook: string; body: string }> {
  const { hook, body } = splitHook(chapters.map((c) => c.text).join(" "));
  const { channelId, videoId } = run.video;
  const key = workKey(channelId, videoId, "script.json");
  await putJson(run.deps.s3, run.deps.assetsBucket, key, { hook, body, chapters, revision: run.revision });
  const now = Date.now();
  const videoWrite = new DynamoWriteModel(run.deps.doc, run.deps.videoTable, VideoTableSchema);
  // A skipped editor reply leaves the step marked failed, so it is closed here
  const updated = await videoWrite.update(
    { channelId, id: videoId },
    {
      UpdateExpression: "SET scriptKey = :sk, #steps.#s = :state, #ts = :now",
      ExpressionAttributeNames: { "#steps": "steps", "#s": "script", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":sk": key,
        ":state": { status: "done", startedAt: now, finishedAt: now, attempts: 1, costUsd: 0 },
        ":now": now,
      },
    },
  );
  if (!updated.ok) throw new Error(updated.error.message);
  return { hook, body };
}

// Step 3: write the script one model call at a time; every finished part is saved, so a retry never pays twice
export async function buildScript(
  deps: BuildDeps,
  input: Video & { attempt?: number },
  ctx: RequestContext,
): Promise<LayerResponse<ScriptResult>> {
  const prep = await prepareStep(deps, input.channelId, "script", { ctx });
  if (!prep.ok) return prep;
  const writer = prep.data;
  const loaded = await loadChannelAndPitch(deps, input, ctx);
  if (!loaded.ok) return loaded;
  const { channel, pitch } = loaded.data;
  // A rebuild comment starts a new revision; a retry stays on the same one and reuses its parts
  const rebuild = await loadRebuildFeedback(deps, input);
  if (!rebuild.ok) return rebuild;
  const feedback = rebuild.data;
  const run: Run = { deps, video: { channelId: input.channelId, videoId: input.videoId }, revision: feedback.length, attempt: input.attempt };
  const scriptKey = workKey(input.channelId, input.videoId, "script.json");
  if (await s3ObjectExists(deps.s3, deps.assetsBucket, scriptKey)) {
    const own = await getJson<SavedScript>(deps.s3, deps.assetsBucket, scriptKey);
    // Joining the parts again would undo the owner's edits
    if (own.edited && own.revision === run.revision) {
      return ok<ScriptResult>({ pending: false, hook: own.hook, body: own.body, bannedTopics: [], minWords: 0, maxWords: 0, edited: true });
    }
  }
  const capCheck = () => assertWithinCap(deps, input.channelId, input.videoId);

  const title = pitch.title ?? "Untitled";
  const bannedTopics = channel.bible?.bannedTopics ?? [];
  const voice = { tone: channel.bible?.tone, audience: channel.bible?.audience };
  const direction = { summary: pitch.summary, productionPrompt: pitch.productionPrompt };
  // A started draft keeps its own length, so a later change of the channel cannot invalidate paid chapters
  const saved = (await hasPart(run, "outline")) ? await readPart<Outline>(run, "outline") : null;
  const length = saved?.length ? ok(saved.length) : requestedLength(channel, pitch);
  if (!length.ok) return length;
  const { minMinutes, maxMinutes } = length.data;
  const plan = chapterPlan(minMinutes, maxMinutes);
  // The mock provider returns short placeholders, so its lengths are not judged
  const mock = writer.setting.provider === "mock";

  // 1. Outline
  if (!saved) {
    const cap = await capCheck();
    if (!cap.ok) return cap;
    const instructions = await instructionsFor(deps, { channelId: input.channelId, step: "script", promptKey: "outline" }, ctx);
    if (!instructions.ok) return instructions;
    const messages = buildOutlinePrompt({
      title,
      researchJson: await readResearchNotes(deps, input),
      chapters: plan.chapters,
      bannedTopics,
      feedback,
      ...voice,
      ...direction,
      instructions: instructions.data,
    });
    const res = await askModel(run, writer, "outline", messages, (raw) => parseOutline(raw, plan.chapters, mock, bannedTopics));
    if (!res.ok) return askAgain(run, "outline", res);
    await savePart(run, "outline", { ...res.data.value, length: length.data }, writer.setting, res.data.reply);
    return PENDING;
  }
  const outline = withoutTopics(saved, mock ? [] : bannedTopics);
  const outlineJson = JSON.stringify(outline);
  const count = outline.chapters.length;
  // About 150 spoken words per minute; the mock provider keeps a lenient range
  const minWords = mock ? 10 : Math.round(minMinutes * 150 * 0.6);
  const maxWords = mock ? 5000 : Math.round(maxMinutes * 150 * 1.4);
  // Narrowed by the outline's real chapter count, so that the chapters always add up to the script's range
  const chapterRules = (index: number): ChapterRules | null =>
    mock
      ? null
      : {
          minWords: Math.max(Math.ceil(plan.wordsPerChapter * MIN_CHAPTER_SHARE), Math.ceil(minWords / count)),
          maxWords: Math.min(Math.floor(plan.wordsPerChapter * MAX_CHAPTER_SHARE), Math.floor(maxWords / count)),
          bannedTopics,
          opensVideo: index === 1,
        };
  // The planned length, pulled inside what the rules accept
  const askedWords = (index: number): number => {
    const rules = chapterRules(index);
    if (!rules) return plan.wordsPerChapter;
    const low = Math.ceil(rules.minWords * (1 + ASK_MARGIN));
    const high = Math.floor(rules.maxWords * (1 - ASK_MARGIN));
    return Math.min(Math.max(plan.wordsPerChapter, low), high);
  };
  const chapterMessages = async (index: number, previous: string, extra: { editorNotes?: string; draft?: string } = {}) => {
    const instructions = await instructionsFor(deps, { channelId: input.channelId, step: "script", promptKey: "chapter" }, ctx);
    if (!instructions.ok) return instructions;
    return ok(
      buildChapterPrompt({
        outlineJson,
        index,
        words: askedWords(index),
        previousEnd: lastWords(previous),
        researchJson: await readResearchNotes(deps, input),
        bannedTopics,
        feedback,
        ...voice,
        ...direction,
        ...extra,
        instructions: instructions.data,
      }),
    );
  };

  // 2. Chapters, in order; one that breaks a changed rule is written again, unless its rewrite is fine
  const drafts: string[] = [];
  for (let no = 1; no <= count; no++) {
    const name = `chapter-${no}`;
    const rules = chapterRules(no);
    const kept = (await savedText(run, name, rules)) ?? (await savedText(run, `rewrite-${no}`, rules));
    if (kept !== undefined) {
      drafts.push(kept);
      continue;
    }
    const cap = await capCheck();
    if (!cap.ok) return cap;
    const messages = await chapterMessages(no, drafts[no - 2] ?? "");
    if (!messages.ok) return messages;
    const res = await askModel(run, writer, "chapter", messages.data, (raw) => parseChapter(raw, rules));
    if (!res.ok) return askAgain(run, name, res);
    await savePart(run, name, res.data.value, writer.setting, res.data.reply);
    return PENDING;
  }

  // 3. One editor pass, by the revision model
  if (!(await hasPart(run, "review"))) {
    const editor = await prepareEditor(run, "revision", ctx);
    if (!editor.ok) {
      await skipPart(run, "review", { weak: [] }, editor.error.message);
      return PENDING;
    }
    const cap = await capCheck();
    if (!cap.ok) return cap;
    const instructions = await instructionsFor(deps, { channelId: input.channelId, step: "revision", promptKey: "review" }, ctx);
    if (!instructions.ok) return instructions;
    const messages = buildReviewPrompt({
      title,
      outlineJson,
      chapters: drafts,
      researchJson: await readResearchNotes(deps, input),
      bannedTopics,
      feedback,
      instructions: instructions.data,
    });
    const res = await askModel(run, editor.data, "review", messages, (raw) => parseReview(raw, count), true);
    if (res.ok) await savePart(run, "review", res.data.value, editor.data.setting, res.data.reply);
    else await skipPart(run, "review", { weak: [] }, res.error.message);
    return PENDING;
  }

  // 4. Rewrite each weak chapter once
  const { weak } = await readPart<Review>(run, "review");
  const texts = [...drafts];
  for (const { chapter, notes } of weak) {
    const name = `rewrite-${chapter}`;
    const draft = drafts[chapter - 1] ?? "";
    const rules = chapterRules(chapter);
    const part = (await hasPart(run, name)) ? await readPart<Chapter>(run, name) : null;
    if (part?.skipped) continue;
    if (part && checkChapter(part.text, rules).ok) {
      texts[chapter - 1] = part.text;
      continue;
    }
    const cap = await capCheck();
    if (!cap.ok) return cap;
    const messages = await chapterMessages(chapter, texts[chapter - 2] ?? "", { editorNotes: notes, draft });
    if (!messages.ok) return messages;
    const res = await askModel(run, writer, "chapter", messages.data, (raw) => parseChapter(raw, rules), true);
    if (res.ok) await savePart(run, name, res.data.value, writer.setting, res.data.reply);
    else await skipPart(run, name, { text: draft }, res.error.message);
    return PENDING;
  }

  // 5. Everything is written
  const { hook, body } = await assemble(
    run,
    texts.map((text, i) => ({ title: outline.chapters[i]?.title ?? "", text })),
  );
  return ok<ScriptResult>({ pending: false, hook, body, bannedTopics, minWords, maxWords });
}
