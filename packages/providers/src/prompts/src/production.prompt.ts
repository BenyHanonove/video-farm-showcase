// Shared visuals choice
import type { Visuals } from "@vf/shared";

// Chat message type and untrusted delimiter helpers
import type { ChatMessage } from "@vf/providers/clients/src/types/providers.types";
import {
  UNTRUSTED_DATA_INSTRUCTION,
  wrapUntrusted,
} from "@vf/providers/prompts/src/promptDelimiters.helper";

// Build research notes prompt for an approved pitch
export function buildResearchPrompt(input: {
  title: string;
  briefJson: string;
  tone: string;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: `Return JSON research notes with facts, timeline, and 3 narrative angles. ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Research video:\n${wrapUntrusted(input.title)}\nTone:\n${wrapUntrusted(input.tone)}\nBrief:\n${wrapUntrusted(input.briefJson)}`,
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
      content: `Return JSON { "hook": string (20+ chars), "body": string (plain narration text, including the ending; it is narrated right after the hook, so it must not repeat the hook) } at ~150 words per minute. ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Write script for:\n${wrapUntrusted(input.title)}\nLength: ${input.minMinutes}-${input.maxMinutes} minutes.\nBanned topics:\n${wrapUntrusted(banned)}\nResearch:\n${wrapUntrusted(input.researchJson)}`,
    },
  ];
}

// How the scenes prompt asks for each choice of visuals
const VISUALS_INSTRUCTION: Record<Visuals, string> = {
  images: 'Every scene is an "image".',
  clips: 'Every scene is a "video": describe the movement in its visualPrompt.',
  mixed:
    'Choose "video" only where motion really matters, such as the opening or an action moment, for at most one scene in five; describe the movement in its visualPrompt. All other scenes are "image".',
};

// Build scene breakdown and image prompt generation request
export function buildScenesPrompt(input: {
  scriptJson: string;
  basePrompt: string;
  visuals?: Visuals;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: `Split the script into ordered 6-14s scenes. Return JSON { "scenes": [{ "speech": string (the words spoken in this scene), "visual": "image" | "video", "visualPrompt": string (what is on screen), "overlayText": string, "estSeconds": number (6-14) }] }. ${VISUALS_INSTRUCTION[input.visuals ?? "images"]} ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Base visual style:\n${wrapUntrusted(input.basePrompt)}\nScript:\n${wrapUntrusted(input.scriptJson)}`,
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
      content: `Return JSON with title (<=70 chars), description (include AI-assisted disclosure), tags (array of strings), and thumbText (<=5 words). ${UNTRUSTED_DATA_INSTRUCTION}`,
    },
    {
      role: "user",
      content: `Video title:\n${wrapUntrusted(input.title)}\nSummary:\n${wrapUntrusted(input.scriptSummary)}\nChapters:\n${wrapUntrusted(input.chapters.join("\n"))}`,
    },
  ];
}
