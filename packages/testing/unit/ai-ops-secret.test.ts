// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared errors and types
import { ConfigError, EnvKey, type ProviderName } from "@vf/shared";
import { MockChatProvider, MockImageProvider, MockSpeechProvider, type ProviderBundle } from "@vf/providers";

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
        speech: new MockSpeechProvider(),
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

  it("aiGenerateBible parses markdown-fenced model JSON via parseModelJson", async () => {
    const fencedFactory = (): ProviderBundle => ({
      chat: {
        async complete() {
          return {
            data: '```json\n{"niche":"x"}\n```',
            usage: { usd: 0 },
          };
        },
      },
      image: new MockImageProvider(),
      speech: new MockSpeechProvider(),
    });
    const res = await aiGenerateBible(
      { channel: sampleChannel, setting: { provider: "mock", model: "mock", params: {} } },
      async () => undefined,
      fencedFactory,
    );
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.data.bible.niche, "x");
  });
});
