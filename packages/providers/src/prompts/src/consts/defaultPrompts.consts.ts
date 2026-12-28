// Editable prompt keys
import type { PromptKey } from "@vf/shared";

// Built-in prompt pieces
import { BIBLE_PARTS, BIBLE_REVISION_PARTS } from "@vf/providers/prompts/src/bible.prompt";
import { chatParts } from "@vf/providers/prompts/src/chat.prompt";
import { CHAPTER_PARTS, OUTLINE_PARTS, REVIEW_PARTS, SCENE_VISUALS_PARTS } from "@vf/providers/prompts/src/longform.prompt";
import { pitchParts, pitchRevisionParts } from "@vf/providers/prompts/src/pitch.prompt";
import { METADATA_PARTS, RESEARCH_PARTS } from "@vf/providers/prompts/src/production.prompt";
import { defaultInstructions } from "@vf/providers/prompts/src/promptParts.helper";

// Built-in instructions of every editable prompt, without the fixed parts that are always added
export const DEFAULT_PROMPTS: Record<PromptKey, string> = {
  bible: defaultInstructions(BIBLE_PARTS),
  bibleRevision: defaultInstructions(BIBLE_REVISION_PARTS),
  pitch: defaultInstructions(pitchParts(1)),
  pitchRevision: defaultInstructions(pitchRevisionParts()),
  research: defaultInstructions(RESEARCH_PARTS),
  outline: defaultInstructions(OUTLINE_PARTS),
  chapter: defaultInstructions(CHAPTER_PARTS),
  review: defaultInstructions(REVIEW_PARTS),
  scenes: defaultInstructions(SCENE_VISUALS_PARTS),
  metadata: defaultInstructions(METADATA_PARTS),
  chat: defaultInstructions(chatParts("", "")),
};
