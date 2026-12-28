// Untrusted delimiter helpers
import { withoutMarkers } from "@vf/providers/prompts/src/promptDelimiters.helper";

// One piece of a system prompt: plain text is fixed, an editable piece can be replaced by the owner
export type PromptPart = string | { editable: string };

export const editable = (text: string): PromptPart => ({ editable: text });

// The editable pieces as one text: what the owner sees and starts from
export function defaultInstructions(parts: readonly PromptPart[]): string {
  return parts.map((part) => (typeof part === "string" ? "" : part.editable)).join("").trim();
}

// Built-in text in its own order, or the owner's instructions followed by every fixed piece
export function buildSystem(parts: readonly PromptPart[], instructions?: string): string {
  if (!instructions?.trim()) return parts.map((part) => (typeof part === "string" ? part : part.editable)).join("");
  const fixed = parts.flatMap((part) => (typeof part === "string" && part.trim() ? [part.trim()] : []));
  return [withoutMarkers(instructions.trim()), ...fixed].join("\n");
}
