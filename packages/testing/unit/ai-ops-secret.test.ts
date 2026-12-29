// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared errors and types
import { err, ok, type ProviderName } from "@vf/shared";
import { createProviders, MockChatProvider, MockImageProvider, MockSpeechProvider, MockVideoProvider, type ProviderBundle } from "@vf/providers";

// Channels and pitches AI ops under test
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";
import { aiGenerateBible, aiReviseBible } from "@vf/channels/infrastructure/ai/ai.ops";
import { aiGeneratePitches, aiRevisePitch } from "@vf/pitches/infrastructure/ai/ai.ops";

const sampleChannel: ChannelDto = {
  id: "01J00000000000000000000001",
  name: "Lost Probes",
  language: "en",
  nicheSeed: "space history",
  status: "draft",
  bibleStatus: "generating",
  artStyleId: "01J00000000000000000000009",
  createdAt: 1000,
  timestamp: 1000,
};

// A mock model must never ask for the key
const noKey = async (): Promise<never> => assert.fail("asked for the key");

describe("AI ops OpenRouter key resolution", () => {
  it("aiGenerateBible succeeds with mock setting without requiring an API key", async () => {
    const res = await aiGenerateBible({ channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } }, noKey);
    assert.equal(res.ok, true);
  });

  it("aiGenerateBible and aiReviseBible return the account service's error and call no provider", async () => {
    const refused = err("Policy", "No OpenRouter key is set. Add one in the dashboard Settings.");
    const setting = { provider: "openrouter" as const, model: "openai/gpt-4o-mini", params: {} };
    const noFactory = (): ProviderBundle => assert.fail("no provider without a key");
    const mockBible = await aiGenerateBible({ channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } }, noKey);
    assert.ok(mockBible.ok);
    assert.deepEqual(await aiGenerateBible({ channel: sampleChannel, setting }, async () => refused, noFactory), refused);
    const revised = await aiReviseBible({ currentBible: mockBible.data.bible, comment: "tighter", setting }, async () => refused, noFactory);
    assert.deepEqual(revised, refused);
  });

  it("aiGenerateBible passes resolved key to provider factory for openrouter", async () => {
    let seenProvider: ProviderName | undefined;
    let seenKey: string | undefined;
    const fakeFactory = (provider: ProviderName, apiKey?: string): ProviderBundle => {
      seenProvider = provider;
      seenKey = apiKey;
      return {
        chat: new MockChatProvider(),
        image: new MockImageProvider(),
        speech: new MockSpeechProvider(), video: new MockVideoProvider(),
      };
    };

    const res = await aiGenerateBible(
      {
        channel: sampleChannel,
        setting: { provider: "openrouter", model: "openai/gpt-4o-mini", params: {} },
      },
      async () => ok({ apiKey: "sk-test" }),
      fakeFactory,
    );
    assert.equal(res.ok, true);
    assert.equal(seenProvider, "openrouter");
    assert.equal(seenKey, "sk-test");
  });

  it("aiGeneratePitches and aiRevisePitch return the account service's error and call no provider", async () => {
    const refused = err("Policy", "No OpenRouter key is set. Add one in the dashboard Settings.");
    const setting = { provider: "openrouter" as const, model: "m", params: {} };
    const noFactory = (): ProviderBundle => assert.fail("no provider without a key");
    assert.deepEqual(await aiGeneratePitches({ bible: {}, existingTopics: [], count: 2, setting }, async () => refused, noFactory), refused);
    const pitch = { title: "The Last Signal From Mars Polar Lander", brief: { hook: "h", story: "s", angle: "a", ending: "e" } };
    assert.deepEqual(await aiRevisePitch({ ...pitch, comment: "sharper", setting }, async () => refused, noFactory), refused);
  });

  it("aiRevisePitch puts the channel bible into the prompt", async () => {
    let user = "";
    await aiRevisePitch(
      {
        title: "The Last Signal From Mars Polar Lander",
        brief: { hook: "h", story: "s", angle: "a", ending: "e" },
        comment: "sharper",
        bible: { titleRules: ["P_TITLERULE"] },
        setting: { provider: "mock", model: "mock", params: {} },
      },
      noKey,
      () => ({
        ...createProviders("mock"),
        chat: {
          async complete(req) {
            user = req.messages[1]!.content;
            return { data: "{}", usage: {} };
          },
        },
      }),
    );
    assert.match(user, /P_TITLERULE/);
  });

  it("aiRevisePitch asks again when the summary or production prompt is missing", async () => {
    const pitch = { title: "The Last Signal From Mars Polar Lander", brief: { hook: "h", story: "s", angle: "a", ending: "e" } };
    const full = { ...pitch, summary: "s", productionPrompt: "p" };
    const replies = [JSON.stringify(pitch), JSON.stringify(full)];
    const res = await aiRevisePitch(
      { ...pitch, comment: "sharper", setting: { provider: "mock", model: "mock", params: {} } },
      noKey,
      () => ({ ...createProviders("mock"), chat: { complete: async () => ({ data: replies.shift()!, usage: {} }) } }),
    );
    assert.deepEqual(res.ok && res.data, full);
    assert.equal(replies.length, 0);
  });

  it("aiGenerateBible parses markdown-fenced model JSON via parseModelJson and re-asks once on invalid bible", async () => {
    const validBible = {
      niche: "Space history",
      angle: "Forensic storytelling",
      audience: "Science viewers",
      tone: "Calm",
      motifs: [],
      narrator: { style: "measured", pace: "normal" },
      hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
      titleRules: ["Under 70 chars"],
      thumbnailRules: ["Max 5 words"],
      bannedTopics: ["conspiracies"],
      length: { minMinutes: 8, maxMinutes: 12 },
    };

    // First reply invalid (missing fields), second reply valid fenced JSON -> succeeds after 1 re-ask
    let attempts = 0;
    let secondPrompt = "";
    const reaskFactory = (): ProviderBundle => ({
      chat: {
        async complete(req) {
          attempts += 1;
          if (attempts === 1) {
            return { data: '{"niche":"only-niche"}', usage: { usd: 0 } };
          }
          secondPrompt = req.messages[req.messages.length - 1]?.content ?? "";
          return {
            data: `\`\`\`json\n${JSON.stringify(validBible)}\n\`\`\``,
            usage: { usd: 0 },
          };
        },
      },
      image: new MockImageProvider(),
      speech: new MockSpeechProvider(), video: new MockVideoProvider(),
    });

    const okRes = await aiGenerateBible(
      { channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } },
      noKey,
      reaskFactory,
    );
    assert.equal(okRes.ok, true);
    assert.equal(attempts, 2);
    assert.match(secondPrompt, /Your previous reply was invalid:/);
    if (okRes.ok) {
      assert.equal(okRes.data.bible.niche, "Space history");
    }

    // Invalid twice -> returns Upstream error after exactly 2 attempts
    let failAttempts = 0;
    const alwaysInvalidFactory = (): ProviderBundle => ({
      chat: {
        async complete() {
          failAttempts += 1;
          return { data: "null", usage: { usd: 0 } };
        },
      },
      image: new MockImageProvider(),
      speech: new MockSpeechProvider(), video: new MockVideoProvider(),
    });
    const failRes = await aiGenerateBible(
      { channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } },
      noKey,
      alwaysInvalidFactory,
    );
    assert.equal(failRes.ok, false);
    assert.equal(failAttempts, 2);
    if (!failRes.ok) assert.equal(failRes.error.type, "Upstream");
  });

  it("aiGenerateBible and aiReviseBible strip unknown keys from model replies without retrying", async () => {
    const validBible = {
      niche: "Space history",
      angle: "Forensic storytelling",
      audience: "Science viewers",
      tone: "Calm",
      motifs: [],
      narrator: { style: "measured", pace: "normal" as const },
      hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
      titleRules: ["Under 70 chars"],
      thumbnailRules: ["Max 5 words"],
      bannedTopics: ["conspiracies"],
      length: { minMinutes: 8, maxMinutes: 12 },
    };

    const replyWithExtras = {
      ...validBible,
      artStyle: { basePrompt: "oil painting" },
      extraField: "ignored",
      narrator: { ...validBible.narrator, voiceId: "onyx" },
    };

    let genAttempts = 0;
    const genRes = await aiGenerateBible(
      { channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } },
      noKey,
      () => ({
        ...createProviders("mock"),
        chat: {
          async complete() {
            genAttempts += 1;
            return { data: JSON.stringify(replyWithExtras), usage: { usd: 0 } };
          },
        },
      }),
    );
    assert.equal(genRes.ok, true);
    assert.equal(genAttempts, 1);
    if (genRes.ok) assert.deepEqual(genRes.data.bible, validBible);

    let revAttempts = 0;
    const revRes = await aiReviseBible(
      { currentBible: validBible, comment: "tighter", setting: { provider: "mock", model: "mock", params: {} } },
      noKey,
      () => ({
        ...createProviders("mock"),
        chat: {
          async complete() {
            revAttempts += 1;
            return { data: JSON.stringify(replyWithExtras), usage: { usd: 0 } };
          },
        },
      }),
    );
    assert.equal(revRes.ok, true);
    assert.equal(revAttempts, 1);
    if (revRes.ok) assert.deepEqual(revRes.data.bible, validBible);
  });
});
