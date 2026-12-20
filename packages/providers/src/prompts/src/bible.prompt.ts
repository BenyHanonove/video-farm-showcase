// Chat message type and untrusted delimiter helpers
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";
import {
  UNTRUSTED_DATA_INSTRUCTION,
  wrapUntrusted,
} from "@vf/providers/prompts/src/promptDelimiters.helper";

// Build prompt to generate an initial channel bible as strict JSON
export function buildBiblePrompt(input: {
  name: string;
  nicheSeed: string;
  language: string;
  hint?: string;
}): ChatMessage[] {
  const hintLine = input.hint ? `\nOwner hint:\n${wrapUntrusted(input.hint)}` : "";
  return [
    {
      role: "system",
      content: `You design structured YouTube channel bibles. Return valid JSON only matching ChannelBibleDto. ${UNTRUSTED_DATA_INSTRUCTION}`,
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
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: `You revise an existing YouTube channel bible JSON according to the owner's comment. Return valid JSON only. ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Current bible:\n${wrapUntrusted(input.currentBibleJson)}\n\nOwner comment:\n${wrapUntrusted(input.comment)}`,
    },
  ];
}
