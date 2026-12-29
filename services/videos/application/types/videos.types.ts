// Shared contract types
import type { Visuals } from "@vf/shared";

// Shared input payload passed across build workflow steps
export interface BuildInput {
  channelId: string;
  videoId: string;
  pitchId: string;
  attempt?: number;
  resumeFrom?: string;
  visuals?: Visuals;
}
