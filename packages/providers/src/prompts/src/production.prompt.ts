// Chat message type
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";

// Build research notes prompt for an approved pitch
export function buildResearchPrompt(input: {
  title: string;
  briefJson: string;
  tone: string;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: "Return JSON research notes with facts, timeline, and 3 narrative angles.",
    },
    {
      role: "user",
      content: `Research video "${input.title}".\nTone: ${input.tone}\nBrief: ${input.briefJson}`,
    },
  ];
}

// Build narration script prompt honoring target length and banned topics
export function buildScriptPrompt(input: {
  title: string;
  researchJson: string;
  minMinutes: number;
  maxMinutes: number;
  bannedTopics: string[];
}): ChatMessage[] {
  const banned = input.bannedTopics.length > 0 ? input.bannedTopics.join(", ") : "none";
  return [
    {
      role: "system",
      content: "Return JSON script with hook, sections, and ending at ~150 words per minute.",
    },
    {
      role: "user",
      content: `Write script for "${input.title}". Length: ${input.minMinutes}-${input.maxMinutes} minutes.\nBanned topics: ${banned}\nResearch:\n${input.researchJson}`,
    },
  ];
}

// Build scene breakdown and image prompt generation request
export function buildScenesPrompt(input: {
  scriptJson: string;
  basePrompt: string;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: "Split the script into ordered 6-14s scenes with narration, overlayText, and imagePrompt.",
    },
    {
      role: "user",
      content: `Base visual style: ${input.basePrompt}\nScript:\n${input.scriptJson}`,
    },
  ];
}

// Build YouTube metadata (title, description with chapters, tags, thumbText) prompt
export function buildMetadataPrompt(input: {
  title: string;
  scriptSummary: string;
  chapters: string[];
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: "Return JSON with title (<=70 chars), description (include AI-assisted disclosure), tags, and thumbText (<=5 words).",
    },
    {
      role: "user",
      content: `Video title: ${input.title}\nSummary: ${input.scriptSummary}\nChapters:\n${input.chapters.join("\n")}`,
    },
  ];
}
