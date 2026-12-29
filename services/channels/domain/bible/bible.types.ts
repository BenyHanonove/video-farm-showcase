// Shared model setting type
import type { ModelStepConfig } from "@vf/shared";

// Bible lifecycle status
export type BibleStatus = "none" | "generating" | "ready" | "approved" | "failed";

// Channel bible shape per 04-data-and-events.md
export interface ChannelBible {
  niche: string;
  angle: string;
  audience: string;
  tone: string;
  motifs: Array<{ name: string; description: string; promptSnippet: string }>;
  narrator: { style: string; pace: "slow" | "normal" | "fast" };
  hookPatterns: string[];
  titleRules: string[];
  thumbnailRules: string[];
  bannedTopics: string[];
  length: { minMinutes: number; maxMinutes: number };
}

export interface BibleRevision {
  n: number;
  bible: ChannelBible;
  comment?: string;
  at: number;
}

// Model and the owner's own instructions a bible job runs with
export interface BibleStep {
  setting: ModelStepConfig;
  instructions?: string;
}
