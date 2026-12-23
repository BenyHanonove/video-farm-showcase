// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// LIVE_ENV parser and validator under test
import { buildLiveConfig, parseEnvFile } from "@vf/scripts/syncLiveConfig/src/liveEnv.utils";

// Complete valid LIVE_ENV values, with optional per-test overrides
function validEnv(overrides: Record<string, string> = {}): ReadonlyMap<string, string> {
  return new Map(
    Object.entries({
      VF_EMAIL: "owner@vf.test",
      VF_PASSWORD: "Abcdefgh1234",
      OPENROUTER_API_KEY: "test-key",
      ALERT_EMAIL: "alerts@vf.test",
      CHAT_MODEL: "vendor/chat",
      IMAGE_MODEL: "vendor/image",
      SPEECH_MODEL: "vendor/speech",
      TTS_VOICE: "v1",
      ...overrides,
    }),
  );
}

// Assert the failure names the variable and never prints the rejected value
function assertRejects(name: string, value: string): void {
  assert.throws(
    () => buildLiveConfig(validEnv({ [name]: value })),
    (e: Error) => e.message.includes(name) && (value === "" || !e.message.includes(value)),
  );
}

describe("parseEnvFile", () => {
  it("splits on the first = and strips quotes", () => {
    assert.equal(parseEnvFile('A="x=y"\n# c\n\nB=2').get("A"), "x=y");
  });

  it("strips only one pair of matching quotes", () => {
    const env = parseEnvFile("A='\"q\"'\nB=\"open\nC=a=b\nD=\"");
    assert.equal(env.get("A"), '"q"');
    assert.equal(env.get("B"), '"open');
    assert.equal(env.get("C"), "a=b");
    assert.equal(env.get("D"), '"');
  });

  it("handles CRLF, surrounding spaces, and lines without =", () => {
    const env = parseEnvFile("  A = 1 \r\nnoise\r\n=2\r\nB=3\r\n");
    assert.deepEqual([...env], [["A", "1"], ["B", "3"]]);
  });
});

describe("buildLiveConfig", () => {
  it("returns the credentials and alert address", () => {
    const cfg = buildLiveConfig(validEnv());
    assert.equal(cfg.email, "owner@vf.test");
    assert.equal(cfg.password, "Abcdefgh1234");
    assert.equal(cfg.openRouterKey, "test-key");
    assert.equal(cfg.alertEmail, "alerts@vf.test");
  });

  it("builds 11 openrouter defaults", () => {
    const cfg = buildLiveConfig(validEnv());
    assert.equal(Object.keys(cfg.defaults).length, 11);
    assert.deepEqual(cfg.defaults.voice.params, { voice: "v1" });
    assert.ok(Object.values(cfg.defaults).every((d) => d.provider === "openrouter"));
  });

  it("maps each model variable to its steps", () => {
    const { defaults } = buildLiveConfig(validEnv());
    const chat = ["bible", "pitch", "revision", "research", "script", "scenes", "imagePrompt", "metadata"] as const;
    for (const step of chat) {
      assert.deepEqual(defaults[step], { provider: "openrouter", model: "vendor/chat", params: {} });
    }
    assert.equal(defaults.image.model, "vendor/image");
    assert.equal(defaults.thumbnail.model, "vendor/image");
    assert.equal(defaults.voice.model, "vendor/speech");
  });

  it("names a placeholder without printing it", () => {
    assertRejects("OPENROUTER_API_KEY", "CHANGE_ME");
    assertRejects("VF_EMAIL", "you@example.com");
    assertRejects("CHAT_MODEL", "change_me-model");
  });

  it("names every missing or blank variable", () => {
    for (const name of validEnv().keys()) {
      const env = new Map(validEnv());
      env.delete(name);
      assert.throws(() => buildLiveConfig(env), new RegExp(name));
      assertRejects(name, "");
    }
  });

  it("rejects a weak password and malformed emails by name", () => {
    assertRejects("VF_PASSWORD", "weakpass");
    assertRejects("VF_EMAIL", "not-an-email");
    assertRejects("ALERT_EMAIL", "also-not-an-email");
  });
});
