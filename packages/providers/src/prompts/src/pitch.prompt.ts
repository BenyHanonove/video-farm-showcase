// Chat message type
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";

// Build prompt to generate candidate video pitches avoiding existing topics
export function buildPitchPrompt(input: {
  bibleSummary: string;
  existingTopics: string[];
  count: number;
  hint?: string;
}): ChatMessage[] {
  const avoid = input.existingTopics.length > 0 ? input.existingTopics.join(", ") : "none";
  const hintLine = input.hint ? `\nHint: ${input.hint}` : "";
  return [
    {
      role: "system",
      content: 'Return JSON { "candidates": [{ "title", "topic", "brief": { "hook", "story", "angle", "ending" } }] }.',
    },
    {
      role: "user",
      content: `Generate ${input.count} video pitch candidates.\nBible:\n${input.bibleSummary}\nAvoid topics: ${avoid}${hintLine}`,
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
      content: 'Revise the pitch based on owner feedback. Return JSON { "title", "brief": { "hook", "story", "angle", "ending" } }.',
    },
    {
      role: "user",
      content: `Title: ${input.title}\nBrief: ${input.briefJson}\nOwner comment: ${input.comment}`,
    },
  ];
}
