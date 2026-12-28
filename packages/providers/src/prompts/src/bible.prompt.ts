// Chat message type and untrusted delimiter helpers
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";
import {
  UNTRUSTED_DATA_INSTRUCTION,
  wrapUntrusted,
} from "@vf/providers/prompts/src/promptDelimiters.helper";
import { buildSystem, editable, type PromptPart } from "@vf/providers/prompts/src/promptParts.helper";

// JSON shape and limits mirrored from the channels ChannelBibleSchema
const BIBLE_SHAPE = `{
"niche": string (1-300 chars), "angle": string (1-300), "audience": string (1-300), "tone": string (1-300),
"artStyle": { "name": string (max 600), "description": string (max 600), "basePrompt": string (1-600), "negativePrompt": string (max 600), "palette": [1-8 "#RRGGBB" hex colors], "aspectRatio": "16:9" | "9:16" | "1:1" },
"motifs": [max 30 of { "name": string (max 200), "description": string (max 200), "promptSnippet": string (max 200) }],
"narrator": { "voiceId": string (1-64), "style": string (max 200), "pace": "slow" | "normal" | "fast" },
"hookPatterns": [at least 5 and at most 30 strings, each max 200],
"titleRules": [max 30 strings, each max 200], "thumbnailRules": [max 30 strings, each max 200], "bannedTopics": [max 30 strings, each max 200],
"length": { "minMinutes": integer 1-60, "maxMinutes": integer 1-60, not below minMinutes }
}`;

const BIBLE_REPLY = `${BIBLE_SHAPE}\n${UNTRUSTED_DATA_INSTRUCTION}`;

export const BIBLE_PARTS: readonly PromptPart[] = [
  editable("You design structured YouTube channel bibles."),
  ` Return valid JSON only, in exactly this shape:\n${BIBLE_REPLY}`,
];

export const BIBLE_REVISION_PARTS: readonly PromptPart[] = [
  editable("You revise an existing YouTube channel bible JSON according to the owner's comment."),
  ` Return valid JSON only, the whole bible in exactly this shape:\n${BIBLE_REPLY}`,
];

// Build prompt to generate an initial channel bible as strict JSON
export function buildBiblePrompt(input: {
  name: string;
  nicheSeed: string;
  language: string;
  hint?: string;
  instructions?: string;
}): ChatMessage[] {
  const hintLine = input.hint ? `\nOwner hint:\n${wrapUntrusted(input.hint)}` : "";
  return [
    {
      role: "system",
      content: buildSystem(BIBLE_PARTS, input.instructions),
    },
    {
      role: "user",
      content: `Create a channel bible for:\n${wrapUntrusted(input.name)}\nNiche seed:\n${wrapUntrusted(input.nicheSeed)}\nLanguage:\n${wrapUntrusted(input.language)}${hintLine}`,
    },
  ];
}

// Build prompt to revise an existing channel bible based on owner feedback
export function buildBibleRevisionPrompt(input: {
  currentBibleJson: string;
  comment: string;
  instructions?: string;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: buildSystem(BIBLE_REVISION_PARTS, input.instructions),
    },
    {
      role: "user",
      content: `Current bible:\n${wrapUntrusted(input.currentBibleJson)}\n\nOwner comment:\n${wrapUntrusted(input.comment)}`,
    },
  ];
}
