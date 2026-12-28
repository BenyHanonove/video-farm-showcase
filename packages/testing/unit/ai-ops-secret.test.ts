// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared errors and types
import { ConfigError, EnvKey, type ProviderName } from "@vf/shared";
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
  youtubeLinked: false,
  createdAt: 1000,
  timestamp: 1000,
};

describe("AI ops OpenRouter key resolution", () => {
  it("aiGenerateBible succeeds with mock setting without requiring an API key", async () => {
    let called = false;
    const res = await aiGenerateBible(
      {
        channel: sampleChannel,
        setting: { provider: "mock", model: "mock", params: {} },
      },
      async () => {
        called = true;
        return undefined;
      },
    );
    assert.equal(res.ok, true);
    assert.equal(called, false);
  });

  it("aiGenerateBible maps ConfigError from resolveKey to Upstream without leaking SSM path", async () => {
    const res = await aiGenerateBible(
      {
        channel: sampleChannel,
        setting: { provider: "openrouter", model: "openai/gpt-4o-mini", params: {} },
      },
      async () => {
        throw new ConfigError("OpenRouter API key parameter /vf/live/openrouter/api-key is missing", [EnvKey.OpenRouterApiKey]);
      },
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.equal(res.error.message.includes("/vf/"), false);
    }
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
      async () => "sk-test",
      fakeFactory,
    );
    assert.equal(res.ok, true);
    assert.equal(seenProvider, "openrouter");
    assert.equal(seenKey, "sk-test");
  });

  it("aiReviseBible, aiGeneratePitches, and aiRevisePitch map ConfigError to Upstream cleanly", async () => {
    const failingKey = async (): Promise<string | undefined> => {
      throw new ConfigError("Missing /vf/dev/openrouter/api-key", [EnvKey.OpenRouterApiKey]);
    };

    const mockBibleRes = await aiGenerateBible(
      { channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } },
      async () => undefined,
    );
    assert.equal(mockBibleRes.ok, true);
    if (!mockBibleRes.ok) return;

    const revBible = await aiReviseBible(
      { currentBible: mockBibleRes.data.bible, comment: "tighter", setting: { provider: "openrouter", model: "m", params: {} } },
      failingKey,
    );
    assert.equal(revBible.ok, false);
    if (!revBible.ok) {
      assert.equal(revBible.error.type, "Upstream");
      assert.equal(revBible.error.message.includes("/vf/"), false);
    }

    const genPitches = await aiGeneratePitches(
      { bible: mockBibleRes.data.bible, existingTopics: [], count: 2, setting: { provider: "openrouter", model: "m", params: {} } },
      failingKey,
    );
    assert.equal(genPitches.ok, false);
    if (!genPitches.ok) {
      assert.equal(genPitches.error.type, "Upstream");
      assert.equal(genPitches.error.message.includes("/vf/"), false);
    }

    const revPitch = await aiRevisePitch(
      {
        title: "The Last Signal From Mars Polar Lander",
        brief: { hook: "h", story: "s", angle: "a", ending: "e" },
        comment: "sharper",
        setting: { provider: "openrouter", model: "m", params: {} },
      },
      failingKey,
    );
    assert.equal(revPitch.ok, false);
    if (!revPitch.ok) {
      assert.equal(revPitch.error.type, "Upstream");
      assert.equal(revPitch.error.message.includes("/vf/"), false);
    }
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
      async () => undefined,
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
      async () => undefined,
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
      artStyle: {
        name: "Oil",
        description: "Painterly",
        basePrompt: "retro space oil",
        negativePrompt: "watermark",
        palette: ["#0b132b", "#e0fbfc"],
        aspectRatio: "16:9",
      },
      motifs: [],
      narrator: { voiceId: "onyx", style: "measured", pace: "normal" },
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
            data: `\`\`\`json\n${JSON.stringify({ ...validBible, isAdmin: true })}\n\`\`\``,
            usage: { usd: 0 },
          };
        },
      },
      image: new MockImageProvider(),
      speech: new MockSpeechProvider(), video: new MockVideoProvider(),
    });

    const okRes = await aiGenerateBible(
      { channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } },
      async () => undefined,
      reaskFactory,
    );
    assert.equal(okRes.ok, true);
    assert.equal(attempts, 2);
    assert.match(secondPrompt, /Your previous reply was invalid:/);
    if (okRes.ok) {
      assert.equal(okRes.data.bible.niche, "Space history");
      assert.equal("isAdmin" in okRes.data.bible, false);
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
      async () => undefined,
      alwaysInvalidFactory,
    );
    assert.equal(failRes.ok, false);
    assert.equal(failAttempts, 2);
    if (!failRes.ok) assert.equal(failRes.error.type, "Upstream");
  });
});
