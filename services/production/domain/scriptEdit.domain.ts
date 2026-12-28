// Shared response helpers and types
import { err, ok, type LayerResponse, type Visuals } from "@vf/shared";

// Scene contracts and the planning rules every save goes through again
import type { SceneEdit } from "@vf/production/domain/production.contract";
import { splitHook, WORDS_PER_SECOND } from "@vf/production/domain/narration.domain";
import { limitPauses } from "@vf/production/domain/sound.domain";
import { countWords, planScenes, replacePicture, type RawScene } from "@vf/production/domain/video.domain";

// Most narration words the owner may give one scene
export const MAX_EDITED_WORDS = 60;

// script.json as the writer saves it
export interface SavedScript {
  hook: string;
  body: string;
  chapters?: Array<{ title: string; text: string }>;
  revision?: number;
  // The owner changed it, so a retry of the same revision keeps it as it is
  edited?: boolean;
}

export const spokenText = (scenes: Array<{ speech: string }>): string => scenes.map((scene) => scene.speech).join(" ");

// Turn the owner's whole scene list into the script and scenes to save, which must always tell the same words
export function applyScriptEdit(input: {
  script: SavedScript;
  scenes: RawScene[];
  edits: SceneEdit[];
  visuals: Visuals;
  basePrompt: string;
  negativePrompt: string;
  maxSecondsPerImage?: number;
  // The pictures are paid for: every scene keeps the art style it was made with
  rendered?: boolean;
  // Undo puts back what the planner wrote, which may be longer than an edit may be
  restoring?: boolean;
}): LayerResponse<{ script: SavedScript; scenes: RawScene[] }> {
  const { script, edits } = input;
  if (input.scenes.some((scene) => scene.picture === undefined)) {
    return err("Conflict", "This script was planned by an older version and cannot be edited");
  }
  if (!edits.length) return err("Validation", "A script needs at least one scene");

  const saved = new Map(input.scenes.map((scene) => [scene.no, scene]));
  const rawScenes: RawScene[] = [];
  let lastNo = 0;
  // A new scene joins the chapter of the scene before it
  let chapter = input.scenes[0]?.chapter ?? 1;
  for (const [index, edit] of edits.entries()) {
    const at = `Scene ${index + 1}`;
    const known = edit.no === undefined ? undefined : saved.get(edit.no);
    if (edit.no !== undefined) {
      if (!known) return err("Validation", `${at}: there is no saved scene ${edit.no}`);
      if (edit.no <= lastNo) return err("Validation", `${at}: saved scenes must keep their order`);
      lastNo = edit.no;
    }
    const speech = edit.speech.trim();
    const words = countWords(speech);
    if (!words) return err("Validation", `${at} has no narration`);
    const changed = speech !== known?.speech;
    if (changed && !input.restoring && words > MAX_EDITED_WORDS) return err("Validation", `${at} has ${words} words; the most is ${MAX_EDITED_WORDS}`);
    const picture = edit.picture?.trim() || known?.picture;
    if (!picture) return err("Validation", `${at} needs a picture description`);
    chapter = known?.chapter ?? chapter;
    rawScenes.push({
      ...(known ?? { overlayText: "", visual: "image" as const, ...(script.revision !== undefined ? { revision: script.revision } : {}) }),
      ...(edit.overlayText !== undefined ? { overlayText: edit.overlayText } : {}),
      ...(edit.pause !== undefined ? { pause: edit.pause || undefined } : {}),
      no: index + 1,
      chapter,
      speech,
      visualPrompt: picture,
      estSeconds: changed || !known ? Math.round(words / WORDS_PER_SECOND) : known.estSeconds,
    });
  }

  // Chapters left without a scene disappear
  const chapterNos = [...new Set(rawScenes.map((scene) => scene.chapter!))];
  const { basePrompt, negativePrompt, visuals, maxSecondsPerImage } = input;
  const planned = planScenes({
    rawScenes: limitPauses(rawScenes).map((scene) => ({ ...scene, chapter: chapterNos.indexOf(scene.chapter!) + 1 })),
    basePrompt,
    negativePrompt,
    visuals,
    ...(maxSecondsPerImage ? { maxSecondsPerImage } : {}),
  });
  if (!planned.ok) return planned;
  const scenes = planned.data.map((scene, index) => {
    const known = saved.get(edits[index]?.no ?? 0);
    return input.rendered && known ? { ...scene, visualPrompt: replacePicture(known, scene.picture ?? "") } : scene;
  });
  const chapters = script.chapters && chapterNos.map((no, index) => ({
    title: script.chapters?.[no - 1]?.title ?? "",
    text: spokenText(scenes.filter((scene) => scene.chapter === index + 1)),
  }));
  return ok({
    script: { ...script, ...splitHook(spokenText(scenes)), ...(chapters ? { chapters } : {}), edited: true },
    scenes,
  });
}
