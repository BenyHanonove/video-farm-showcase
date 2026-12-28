// Prompts subject: prompt builders for bible, pitch, and production pipelines
import {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
} from "@vf/providers/prompts/src/bible.prompt";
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
  buildScenesPrompt,
  buildScriptPrompt,
} from "@vf/providers/prompts/src/production.prompt";

export {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
  buildChapterPrompt,
  buildMetadataPrompt,
  buildOutlinePrompt,
  buildPitchPrompt,
  buildPitchRevisionPrompt,
  buildResearchPrompt,
  buildReviewPrompt,
  buildSceneVisualsPrompt,
  buildScenesPrompt,
  buildScriptPrompt,
};
