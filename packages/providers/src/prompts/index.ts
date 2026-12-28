// Prompts subject: prompt builders for bible, pitch, and production pipelines
import {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
} from "@vf/providers/prompts/src/bible.prompt";
import { buildChatPrompt } from "@vf/providers/prompts/src/chat.prompt";
import { DEFAULT_PROMPTS } from "@vf/providers/prompts/src/consts/defaultPrompts.consts";
import {
  buildChapterPrompt,
  buildOutlinePrompt,
  buildReviewPrompt,
  buildSceneVisualsPrompt,
} from "@vf/providers/prompts/src/longform.prompt";
import {
  buildPitchPrompt,
  buildPitchRevisionPrompt,
} from "@vf/providers/prompts/src/pitch.prompt";
import {
  buildMetadataPrompt,
  buildResearchPrompt,
} from "@vf/providers/prompts/src/production.prompt";
import { buildThumbnailPrompt } from "@vf/providers/prompts/src/thumbnail.prompt";

export {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
  buildChapterPrompt,
  buildChatPrompt,
  buildMetadataPrompt,
  buildOutlinePrompt,
  buildPitchPrompt,
  buildPitchRevisionPrompt,
  buildResearchPrompt,
  buildReviewPrompt,
  buildSceneVisualsPrompt,
  buildThumbnailPrompt,
  DEFAULT_PROMPTS,
};
