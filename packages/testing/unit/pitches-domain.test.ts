// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions under test
import {
  canTransitionPitch,
  dedupePitchCandidates,
  normalizeTopicKey,
  tokenJaccard,
  validatePitchCandidate,
  validatePitchRevision,
  type PitchCandidate,
} from "@vf/pitches/domain/pitch.domain";
import {
  ApproveRejectPitchRequestSchema,
  BatchPitchesRequestSchema,
  CommentPitchRequestSchema,
  CreatePitchRequestSchema,
  GeneratePitchesRequestSchema,
  PitchDtoSchema,
  PitchTableSchema,
  UpdatePitchRequestSchema,
} from "@vf/pitches/domain/pitches.contract";

const VALID_PITCH_ID = "01J00000000000000000000001";
const VALID_CHANNEL_ID = "01J00000000000000000000002";

const brief = {
  hook: "A signal stopped in deep space.",
  story: "Engineers raced to diagnose the fault.",
  angle: "Forensic mission timeline.",
  ending: "What we learned for future probes.",
};

const validPitchDto = {
  id: VALID_PITCH_ID,
  channelId: VALID_CHANNEL_ID,
  status: "pending_review" as const,
  revision: 1,
  title: "Why The Galileo Antenna Never Opened Fully",
  brief,
  conceptThumbKey: "pitches/c1/p1/concept-r1.png",
  conceptThumbUrl: "https://example.com/thumb.png",
  revisions: [
    {
      n: 1,
      title: "Why The Galileo Antenna Never Opened Fully",
      brief,
      conceptThumbKey: "pitches/c1/p1/concept-r1.png",
      at: 1000,
    },
  ],
  topicKey: "galileo high gain antenna failure",
  createdAt: 1000,
  timestamp: 1000,
};

describe("pitches domain", () => {
  it("normalizes topic keys (including Unicode/Hebrew/accents) and computes token-Jaccard similarity", () => {
    assert.equal(normalizeTopicKey("Mars Polar Lander, 1999!"), "mars polar lander 1999");
    assert.equal(normalizeTopicKey("Café Mars!"), "cafe mars");
    const hebrew = normalizeTopicKey("מה קרה לחללית?");
    assert.ok(hebrew.length > 0);
    assert.equal(hebrew, normalizeTopicKey("מה   קרה לחללית!"));
    assert.equal(tokenJaccard("mars polar lander 1999", "mars polar lander"), 0.75);
    assert.equal(tokenJaccard("apollo 13 oxygen tank", "voyager golden record"), 0);
  });

  it("matches banned topics as contiguous token sequences without substring false positives", () => {
    const kept = dedupePitchCandidates({
      candidates: [
        // "war" must NOT match "software"
        { title: "The Software Bug That Ended A Mars Mission", topic: "software flight computer bug", brief },
        // "cold war" MUST match contiguous phrase
        { title: "Inside The Cold War Space Race Secrets", topic: "inside the cold war era", brief },
        // Hebrew banned phrase MUST match
        { title: "הסיפור האמיתי מאחורי תיאוריית קשר בחלל העמוק", topic: "תיאוריית קשר בחלל", brief },
      ],
      existingTopicKeys: [],
      bannedTopics: ["war", "cold war", "תיאוריית קשר"],
      count: 5,
    });
    assert.equal(kept.length, 1);
    assert.equal(kept[0]!.topicKey, "software flight computer bug");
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

  it("validatePitchCandidate, validatePitchRevision, and dedupe drop malformed candidates without throwing", () => {
    const valid = validatePitchCandidate({
      title: "Why The Galileo Antenna Never Opened Fully",
      topic: "galileo antenna failure",
      brief,
      extraField: "ignored",
    } as never);
    assert.equal(valid.ok, true);
    if (valid.ok) assert.equal("extraField" in valid.data, false);

    assert.equal(validatePitchCandidate({ topic: "x", brief } as never).ok, false);
    assert.equal(validatePitchCandidate({ title: "short", topic: "valid topic", brief }).ok, false);
    assert.equal(validatePitchCandidate({ title: "Why The Galileo Antenna Never Opened Fully", topic: 123, brief } as never).ok, false);

    // dedupe drops malformed entries (missing title, numeric topic, short title) without throwing
    const kept = dedupePitchCandidates({
      candidates: [
        { topic: "no title here", brief } as never,
        { title: "short", topic: "too short title", brief },
        { title: "Why The Galileo Antenna Never Opened Fully", topic: 42, brief } as never,
        { title: "Why The Galileo Antenna Never Opened Fully", topic: "galileo antenna failure", brief },
      ],
      existingTopicKeys: [],
      bannedTopics: [],
      count: 3,
    });
    assert.equal(kept.length, 1);
    assert.equal(kept[0]!.topicKey, "galileo antenna failure");

    // validatePitchRevision rejects missing title and accepts valid revision
    assert.equal(validatePitchRevision({ brief } as never).ok, false);
    assert.equal(
      validatePitchRevision({ title: "Why The Galileo Antenna Never Opened Fully", brief }).ok,
      true,
    );
  });

  it("enforces allowed pitch status transitions", () => {
    assert.equal(canTransitionPitch("generating", "pending_review"), true);
    assert.equal(canTransitionPitch("pending_review", "revising"), true);
    assert.equal(canTransitionPitch("pending_review", "approved"), true);
    assert.equal(canTransitionPitch("pending_review", "rejected"), true);
    assert.equal(canTransitionPitch("approved", "rejected"), false);
    assert.equal(canTransitionPitch("rejected", "approved"), false);
  });

  it("defines PitchTableSchema with channelId/id keys and byStatus + byId GSIs", () => {
    assert.equal(PitchTableSchema.logicalName, "PitchesPitch");
    assert.equal(PitchTableSchema.hashKey, "channelId");
    assert.equal(PitchTableSchema.rangeKey, "id");
    assert.deepEqual(PitchTableSchema.gsis, [
      { name: "byStatus", hashKey: "owner", rangeKey: "statusCreatedAt" },
      { name: "byId", hashKey: "id" },
    ]);
  });

  it("strictly validates PitchDtoSchema and rejects leaked storage fields", () => {
    assert.equal(PitchDtoSchema.safeParse(validPitchDto).success, true);
    assert.equal(PitchDtoSchema.safeParse({ ...validPitchDto, owner: "owner-1" }).success, false);
    assert.equal(
      PitchDtoSchema.safeParse({ ...validPitchDto, statusCreatedAt: "pending_review#1000" }).success,
      false,
    );
    assert.equal(PitchDtoSchema.safeParse({ ...validPitchDto, lastEditor: "api" }).success, false);
  });

  it("validates inbound pitch request DTO schemas strictly", () => {
    assert.equal(GeneratePitchesRequestSchema.safeParse({ count: 3 }).success, true);
    assert.equal(GeneratePitchesRequestSchema.safeParse({ count: 0 }).success, false);
    assert.equal(GeneratePitchesRequestSchema.safeParse({ count: 11 }).success, false);
    assert.equal(GeneratePitchesRequestSchema.safeParse({ count: 2, extra: true }).success, false);

    assert.equal(CommentPitchRequestSchema.safeParse({ text: "sharper hook", timestamp: 1 }).success, true);
    assert.equal(CommentPitchRequestSchema.safeParse({ text: "   ", timestamp: 1 }).success, false);
    assert.equal(CommentPitchRequestSchema.safeParse({ text: "sharper hook" }).success, false);
    assert.equal(CommentPitchRequestSchema.safeParse({ text: "sharper hook", timestamp: 1, extra: 1 }).success, false);

    assert.equal(ApproveRejectPitchRequestSchema.safeParse({ timestamp: 1 }).success, true);
    assert.equal(ApproveRejectPitchRequestSchema.safeParse({ timestamp: 1, reason: "dup" }).success, true);
    assert.equal(ApproveRejectPitchRequestSchema.safeParse({ reason: "dup" }).success, false);

    assert.equal(BatchPitchesRequestSchema.safeParse({ approve: [VALID_PITCH_ID] }).success, true);
    assert.equal(BatchPitchesRequestSchema.safeParse({ approve: [VALID_PITCH_ID], timestamp: 1 }).success, true);
    assert.equal(BatchPitchesRequestSchema.safeParse({ approve: [] }).success, false);
    assert.equal(BatchPitchesRequestSchema.safeParse({ reject: [] }).success, false);
    assert.equal(BatchPitchesRequestSchema.safeParse({}).success, false);
    assert.equal(BatchPitchesRequestSchema.safeParse({ approve: ["not-a-ulid"] }).success, false);
    assert.equal(BatchPitchesRequestSchema.safeParse({ approve: [VALID_PITCH_ID, VALID_PITCH_ID] }).success, false);
    assert.equal(BatchPitchesRequestSchema.safeParse({ approve: [VALID_PITCH_ID], reject: [VALID_PITCH_ID] }).success, false);
    assert.equal(
      BatchPitchesRequestSchema.safeParse({ approve: [VALID_PITCH_ID], comments: { [VALID_PITCH_ID]: "fix" } }).success,
      false,
    );
  });
});

describe("pitch texts and owner fields", () => {
  const title = "Why The Galileo Antenna Never Opened Fully";

  it("keeps the summary and production prompt through validation and dedupe, cutting long ones at a word", () => {
    const candidate = { title, topic: "galileo antenna failure", brief, summary: " short ", productionPrompt: "word ".repeat(400) };
    const [kept] = dedupePitchCandidates({ candidates: [candidate], existingTopicKeys: [], bannedTopics: [], count: 1 });
    assert.equal(kept?.summary, "short");
    assert.ok(kept!.productionPrompt!.length <= 1500 && kept!.productionPrompt!.endsWith("word"));

    // A revision may carry the owner's longer prompt
    const revised = validatePitchRevision({ ...candidate, summary: "s".repeat(600) });
    assert.ok(revised.ok);
    assert.equal(revised.data.productionPrompt, candidate.productionPrompt.trim());
    assert.equal(revised.data.summary?.length, 500);
  });

  it("a deleted pitch can only come from review and is final", () => {
    assert.equal(canTransitionPitch("pending_review", "deleted"), true);
    assert.equal(canTransitionPitch("approved", "deleted"), false);
    assert.equal(canTransitionPitch("deleted", "pending_review"), false);
  });

  it("limits what the owner may write", () => {
    const create = (extra: object) => CreatePitchRequestSchema.safeParse({ title: "My own pitch", ...extra }).success;
    assert.equal(create({}), true);
    assert.equal(CreatePitchRequestSchema.safeParse({ summary: "s" }).success, false);
    assert.equal(create({ summary: "s".repeat(501) }), false);
    assert.equal(create({ productionPrompt: "p".repeat(8000) }), true);
    assert.equal(create({ productionPrompt: "p".repeat(8001) }), false);
    for (const targetMinutes of [0, 31, 2.5]) assert.equal(create({ targetMinutes }), false);
    for (const maxSecondsPerImage of [2, 31]) assert.equal(create({ maxSecondsPerImage }), false);
    assert.equal(create({ research: { origin: "owner", notes: "n" } }), true);
    assert.equal(create({ research: { origin: "owner", notes: " " } }), false);
    assert.equal(create({ research: { origin: "ai", notes: "n" } }), false);
    assert.equal(create({ source: "ai" }), false);

    assert.equal(UpdatePitchRequestSchema.safeParse({ timestamp: 1 }).success, false);
    assert.equal(UpdatePitchRequestSchema.safeParse({ timestamp: 1, research: null }).success, true);
    assert.equal(UpdatePitchRequestSchema.safeParse({ timestamp: 1, title: null }).success, false);
  });
});
