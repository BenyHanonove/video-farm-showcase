// Shared chat field type
import type { ChatFields } from "@vf/shared";

// Script contract, limits and video types
import {
  SceneEditSchema,
  type SceneEdit,
  type ScriptDto,
  type VideoChatTarget,
} from "@vf/production/domain/production.contract";
import { MAX_EDITED_WORDS } from "@vf/production/domain/scriptEdit.domain";
import { ARCHIVABLE_STATUSES, countWords, type VideoDto, type VideoStatus } from "@vf/production/domain/video.domain";

// YouTube limits
const MAX_TITLE_CHARS = 100;
const MAX_DESCRIPTION_CHARS = 5000;
const MAX_TAGS_CHARS = 500;
const MAX_NOTE_CHARS = 500;

const { speech, picture, overlayText } = SceneEditSchema.shape;

// Scene fields by chat name; the description names scene 1 and stands for every scene
const SCENE_FIELDS = {
  narration: {
    description: `the spoken words of scene 1, at most ${MAX_EDITED_WORDS} words; for another scene use its number, such as "narration:4"`,
    parse: (value: string) => (countWords(value) <= MAX_EDITED_WORDS ? speech.safeParse(value).data ?? null : null),
  },
  picture: {
    description: 'what the picture of scene 1 shows, in English, without its art style; for another scene use its number, such as "picture:4"',
    parse: (value: string) => picture.safeParse(value).data ?? null,
  },
  overlayText: {
    description: 'the short text shown over scene 1, or "" for none; for another scene use its number, such as "overlayText:4"',
    parse: (value: string) => overlayText.safeParse(value).data ?? null,
  },
};

// Text without the angle brackets YouTube refuses
const plain = (max: number) => (value: string) => {
  const text = value.trim();
  return text && text.length <= max && !/[<>]/.test(text) ? text : null;
};
const tagList = (text: string) => text.split(",").map((tag) => tag.trim()).filter(Boolean);

// Can a message about this part of the video be answered now?
export function canChatAboutVideo(video: VideoDto, target: VideoChatTarget): boolean {
  if (target !== "script") return ARCHIVABLE_STATUSES.includes(video.status) && Boolean(video.package?.videoKey);
  return video.status === "awaiting_script_approval" || ARCHIVABLE_STATUSES.includes(video.status);
}

// A proposal can be applied while the video waits for the owner
export function canChangeVideo(status: VideoStatus): boolean {
  return status === "awaiting_script_approval" || status === "awaiting_approval";
}

function packageFields(pkg: NonNullable<VideoDto["package"]>): ChatFields {
  return {
    title: { description: `the YouTube title, at most ${MAX_TITLE_CHARS} chars, specific and honest`, current: pkg.title, parse: plain(MAX_TITLE_CHARS) },
    description: {
      description: `the YouTube description, at most ${MAX_DESCRIPTION_CHARS} chars; keep its "Chapters:" list as it is`,
      current: pkg.description,
      parse: plain(MAX_DESCRIPTION_CHARS),
    },
    tags: {
      description: `the YouTube tags as one text, separated by commas, at most ${MAX_TAGS_CHARS} chars`,
      current: pkg.tags.join(", "),
      parse: (value) => plain(MAX_TAGS_CHARS)(tagList(value).join(", ")),
    },
  };
}

function sceneFields(script: ScriptDto): ChatFields {
  // Scenes planned by an older version cannot be edited
  if (script.scenes.some((scene) => scene.picture === undefined)) return {};
  return Object.fromEntries(
    script.scenes.flatMap((scene) => [
      [`narration:${scene.no}`, { ...SCENE_FIELDS.narration, current: scene.speech }],
      [`picture:${scene.no}`, { ...SCENE_FIELDS.picture, current: scene.picture ?? "" }],
      [`overlayText:${scene.no}`, { ...SCENE_FIELDS.overlayText, current: scene.overlayText }],
    ]),
  );
}

// What the chat may change; nothing once the video is approved, published or rejected
export function videoChatFields(video: VideoDto, script: ScriptDto | null, target: VideoChatTarget): ChatFields {
  if (!canChangeVideo(video.status) && video.status !== "changes_requested") return {};
  const pkg = video.package;
  if (target === "thumbnail") {
    if (!pkg) return {};
    return {
      thumbnailNote: {
        description: `instructions for drawing a new thumbnail picture, at most ${MAX_NOTE_CHARS} chars; they win over the standard thumbnail style, and the words on the picture stay the same`,
        current: pkg.thumbNote ?? "",
        parse: (value) => (value.trim() && value.trim().length <= MAX_NOTE_CHARS ? value.trim() : null),
      },
    };
  }
  return { ...(target === "video" && pkg ? packageFields(pkg) : {}), ...(script ? sceneFields(script) : {}) };
}

// The fields as the model is told about them: a scene field is listed once
export function chatFieldList(fields: ChatFields): Array<{ name: string; description: string }> {
  return Object.entries(fields)
    .filter(([name]) => !name.includes(":") || name.endsWith(":1"))
    .map(([name, { description }]) => ({ name, description }));
}

// What the model reads about the video
export function videoChatState(video: VideoDto, script: ScriptDto | null, target: VideoChatTarget): string {
  const { status, durationSec, package: pkg } = video;
  if (target === "thumbnail") {
    const opening = script?.scenes.slice(0, 2).map((scene) => scene.speech).join(" ");
    return JSON.stringify({ status, title: pkg?.title, wordsOnThumbnail: pkg?.thumbText, thumbnailNote: pkg?.thumbNote, opening });
  }
  return JSON.stringify({
    status,
    ...(target === "video" ? { title: pkg?.title, description: pkg?.description, tags: pkg?.tags.join(", "), durationSec } : {}),
    chapters: script?.chapters.map((chapter) => chapter.title),
    scenes: script?.scenes.map((scene) => ({
      no: scene.no,
      chapter: scene.chapter,
      narration: scene.speech,
      picture: scene.picture ?? scene.visualPrompt,
      overlayText: scene.overlayText,
    })),
  });
}

export const hasSceneValues = (values: Record<string, string> | undefined): boolean =>
  Object.keys(values ?? {}).some((name) => name.includes(":"));

// Turn chat values into the whole scene list, as the script editor sends it
export function sceneEditsOf(values: Record<string, string>, script: ScriptDto): SceneEdit[] {
  return script.scenes.map(({ no, speech: said }) => ({
    no,
    speech: values[`narration:${no}`] ?? said,
    ...(values[`picture:${no}`] !== undefined ? { picture: values[`picture:${no}`] } : {}),
    ...(values[`overlayText:${no}`] !== undefined ? { overlayText: values[`overlayText:${no}`] } : {}),
  }));
}

// Turn chat values into a package update
export function packageChangesOf(values: Record<string, string>): { title?: string; description?: string; tags?: string[] } {
  const { title, description, tags } = values;
  return {
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(tags !== undefined ? { tags: tagList(tags) } : {}),
  };
}
