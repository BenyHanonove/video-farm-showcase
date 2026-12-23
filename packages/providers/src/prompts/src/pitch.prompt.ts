// Chat message type and untrusted delimiter helpers
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";
import {
  UNTRUSTED_DATA_INSTRUCTION,
  wrapUntrusted,
} from "@vf/providers/prompts/src/promptDelimiters.helper";

// Build prompt to generate candidate video pitches avoiding existing topics
export function buildPitchPrompt(input: {
  bibleSummary: string;
  existingTopics: string[];
  count: number;
  hint?: string;
}): ChatMessage[] {
  const avoid = input.existingTopics.length > 0 ? input.existingTopics.join(", ") : "none";
  const hintLine = input.hint ? `\nHint:\n${wrapUntrusted(input.hint)}` : "";
  return [
    {
      role: "system",
      content: `Return JSON { "candidates": [{ "title", "topic", "brief": { "hook", "story", "angle", "ending" } }] }. Lengths in chars: title 30-70, topic 3-120, each brief field 1-600. ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Generate ${input.count} video pitch candidates.\nBible:\n${wrapUntrusted(input.bibleSummary)}\nAvoid topics:\n${wrapUntrusted(avoid)}${hintLine}`,
    },
  ];
}

// Build prompt to revise a single pitch using an owner comment
export function buildPitchRevisionPrompt(input: {
  title: string;
  briefJson: string;
  comment: string;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: `Revise the pitch based on owner feedback. Return JSON { "title", "brief": { "hook", "story", "angle", "ending" } }. Lengths in chars: title 30-70, each brief field 1-600. ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Title:\n${wrapUntrusted(input.title)}\nBrief:\n${wrapUntrusted(input.briefJson)}\nOwner comment:\n${wrapUntrusted(input.comment)}`,
    },
  ];
}
