// Chat message type
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";

// Build prompt to generate an initial channel bible as strict JSON
export function buildBiblePrompt(input: {
  name: string;
  nicheSeed: string;
  language: string;
  hint?: string;
}): ChatMessage[] {
  const hintLine = input.hint ? `\nOwner hint: ${input.hint}` : "";
  return [
    {
      role: "system",
      content: "You design structured YouTube channel bibles. Return valid JSON only matching ChannelBibleDto.",
    },
    {
      role: "user",
      content: `Create a channel bible for "${input.name}".\nNiche seed: ${input.nicheSeed}\nLanguage: ${input.language}${hintLine}`,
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
      content: "You revise an existing YouTube channel bible JSON according to the owner's comment. Return valid JSON only.",
    },
    {
      role: "user",
      content: `Current bible:\n${input.currentBibleJson}\n\nOwner comment: ${input.comment}`,
    },
  ];
}
