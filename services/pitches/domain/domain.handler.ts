// Shared response helper
import { ok } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import {
  canTransitionPitch,
  dedupePitchCandidates,
  type PitchCandidate,
  type PitchStatus,
} from "@vf/pitches/domain/pitch.domain";

// Composition root for vf-[dev-]pitches-domain (no AWS permissions)
export const handler = createLayerHandler({
  "pitch.dedupe": async (payload) => {
    const p = payload as {
      candidates: PitchCandidate[];
      existingTopicKeys: string[];
      bannedTopics: string[];
      count: number;
    };
    return ok(dedupePitchCandidates(p));
  },
  "pitch.canTransition": async (payload) => {
    const p = payload as { from: PitchStatus; to: PitchStatus };
    return ok({ allowed: canTransitionPitch(p.from, p.to) });
  },
});
