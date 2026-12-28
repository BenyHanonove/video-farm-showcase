// Pipeline prompts whose instructions an owner can replace; the thumbnail prompt is not one of them
export const PROMPT_KEYS = [
  "bible",
  "bibleRevision",
  "pitch",
  "pitchRevision",
  "research",
  "outline",
  "chapter",
  "review",
  "scenes",
  "metadata",
  "chat",
] as const;

export type PromptKey = (typeof PROMPT_KEYS)[number];

// Longest instructions an owner can store
export const MAX_PROMPT_CHARS = 8000;
