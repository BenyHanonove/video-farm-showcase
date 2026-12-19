// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions under test
import {
  canTransitionPitch,
  dedupePitchCandidates,
  normalizeTopicKey,
  tokenJaccard,
  type PitchCandidate,
} from "@vf/pitches/domain/pitch";

const brief = {
  hook: "A signal stopped in deep space.",
  story: "Engineers raced to diagnose the fault.",
  angle: "Forensic mission timeline.",
  ending: "What we learned for future probes.",
};

describe("pitches domain", () => {
  it("normalizes topic keys and computes token-Jaccard similarity", () => {
    assert.equal(normalizeTopicKey("Mars Polar Lander, 1999!"), "mars polar lander 1999");
    assert.equal(tokenJaccard("mars polar lander 1999", "mars polar lander"), 0.75);
    assert.equal(tokenJaccard("apollo 13 oxygen tank", "voyager golden record"), 0);
  });

  it("dedupes candidates against existing topics, self-duplicates, banned topics, and title length", () => {
    const candidates: PitchCandidate[] = [
      // Duplicate of existing topic (>= 0.6 Jaccard)
      { title: "The Last Signal From Mars Polar Lander", topic: "mars polar lander 1999", brief },
      // Banned topic match
      { title: "Did Secret Aliens Destroy The Soviet Probe", topic: "alien conspiracy probe", brief },
      // Title too short (< 30 chars)
      { title: "Too Short Title", topic: "unique short probe", brief },
      // Valid unique candidate
      { title: "Why The Galileo Antenna Never Opened Fully", topic: "galileo high gain antenna failure", brief },
      // Near duplicate of the Galileo candidate above
      { title: "The Galileo High Gain Antenna Jam Explained", topic: "galileo high gain antenna failure story", brief },
      // Second valid unique candidate
      { title: "The Forgotten Moon Probe That orbited Forever", topic: "lunar orbiter silent satellite", brief },
    ];

    const kept = dedupePitchCandidates({
      candidates,
      existingTopicKeys: ["mars polar lander"],
      bannedTopics: ["aliens", "conspiracy"],
      count: 3,
    });

    assert.equal(kept.length, 2);
    assert.equal(kept[0]!.topicKey, "galileo high gain antenna failure");
    assert.equal(kept[1]!.topicKey, "lunar orbiter silent satellite");
  });

  it("enforces allowed pitch status transitions", () => {
    assert.equal(canTransitionPitch("generating", "pending_review"), true);
    assert.equal(canTransitionPitch("pending_review", "revising"), true);
    assert.equal(canTransitionPitch("pending_review", "approved"), true);
    assert.equal(canTransitionPitch("pending_review", "rejected"), true);
    assert.equal(canTransitionPitch("approved", "rejected"), false);
    assert.equal(canTransitionPitch("rejected", "approved"), false);
  });
});
