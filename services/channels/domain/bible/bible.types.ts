// Bible lifecycle status
export type BibleStatus = "none" | "generating" | "ready" | "approved" | "failed";

// Channel bible shape per 04-data-and-events.md
export interface ChannelBible {
  niche: string;
  angle: string;
  audience: string;
  tone: string;
  artStyle: {
    name: string;
    description: string;
    basePrompt: string;
    negativePrompt: string;
    palette: string[];
    aspectRatio: "16:9" | "9:16" | "1:1";
  };
  motifs: Array<{ name: string; description: string; promptSnippet: string }>;
  narrator: { voiceId: string; style: string; pace: "slow" | "normal" | "fast" };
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
