// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Config loader and typed error under test
import { ConfigError, EnvKey, loadConfig } from "@vf/shared";

// Step config parser under test
import { parseStepConfig } from "@vf/production/infrastructure/build/build.ops";

// Insights OAuth state creator under test
import { createOAuthState, type InsightsWriteDeps } from "@vf/insights/infrastructure/insights/write.repository";

describe("loadConfig", () => {
  it("throws one ConfigError naming all missing keys", () => {
    let caught: Error | undefined;
    try {
      loadConfig(
        { PRESENT_KEY: "secret-value" },
        {
          PRESENT_KEY: { required: true },
          MISSING_ONE: { required: true },
          MISSING_TWO: { required: true },
        },
      );
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof ConfigError);
    assert.match(caught.message, /MISSING_ONE/);
    assert.match(caught.message, /MISSING_TWO/);
    assert.doesNotMatch(caught.message, /secret-value/);
    assert.deepEqual(caught.keys, ["MISSING_ONE", "MISSING_TWO"]);
  });

  it("treats empty string as missing for required keys", () => {
    let caught: Error | undefined;
    try {
      loadConfig(
        { EMPTY_KEY: "", BLANK_KEY: "   " },
        {
          EMPTY_KEY: { required: true },
          BLANK_KEY: { required: true },
        },
      );
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof ConfigError);
    assert.match(caught.message, /EMPTY_KEY/);
    assert.match(caught.message, /BLANK_KEY/);
    assert.deepEqual(caught.keys, ["EMPTY_KEY", "BLANK_KEY"]);
  });

  it("applies defaults for missing or empty keys", () => {
    const cfg = loadConfig(
      { EMPTY_OPT: "", EXPLICIT: "custom" },
      {
        MISSING_OPT: { required: false, default: "eu-west-1" },
        EMPTY_OPT: { required: false, default: "fallback" },
        EXPLICIT: { required: true, default: "ignored" },
        NO_DEFAULT_OPT: { required: false },
      },
    );

    assert.deepEqual(cfg, {
      MISSING_OPT: "eu-west-1",
      EMPTY_OPT: "fallback",
      EXPLICIT: "custom",
      NO_DEFAULT_OPT: "",
    });
  });

  it("never includes env values in ConfigError message", () => {
    const sensitiveValue = "sk-super-secret-value-12345";
    let caught: Error | undefined;
    try {
      loadConfig(
        { API_KEY: sensitiveValue, TABLE_NAME: "" },
        {
          API_KEY: { required: true },
          TABLE_NAME: { required: true },
        },
      );
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof ConfigError);
    assert.doesNotMatch(caught.message, new RegExp(sensitiveValue));
    assert.match(caught.message, /TABLE_NAME/);
  });
});

describe("parseStepConfig", () => {
  it("throws ConfigError on malformed JSON", () => {
    let caught: Error | undefined;
    try {
      parseStepConfig("{not valid json", "script", "dev");
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof ConfigError);
    assert.match(caught.message, /script/);
  });

  it("throws ConfigError on missing model field", () => {
    let caught: Error | undefined;
    try {
      parseStepConfig(JSON.stringify({ provider: "openrouter", params: {} }), "research", "dev");
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof ConfigError);
    assert.match(caught.message, /model/i);
  });

  it("throws ConfigError on empty value when STAGE=live", () => {
    const prev = process.env[EnvKey.Stage];
    process.env[EnvKey.Stage] = "live";
    try {
      let err1: Error | undefined;
      try {
        parseStepConfig(undefined, "voice");
      } catch (err: unknown) {
        if (err instanceof Error) err1 = err;
      }
      assert.ok(err1 instanceof ConfigError);
      assert.match(err1.message, /voice/);

      let err2: Error | undefined;
      try {
        parseStepConfig("", "voice");
      } catch (err: unknown) {
        if (err instanceof Error) err2 = err;
      }
      assert.ok(err2 instanceof ConfigError);
    } finally {
      if (prev === undefined) delete process.env[EnvKey.Stage];
      else process.env[EnvKey.Stage] = prev;
    }
  });

  it("returns mock config on empty value when STAGE=dev", () => {
    const prev = process.env[EnvKey.Stage];
    process.env[EnvKey.Stage] = "dev";
    try {
      assert.deepEqual(parseStepConfig(undefined, "voice"), {
        provider: "mock",
        model: "mock",
        params: {},
      });
      assert.deepEqual(parseStepConfig("", "image"), {
        provider: "mock",
        model: "mock",
        params: {},
      });
    } finally {
      if (prev === undefined) delete process.env[EnvKey.Stage];
      else process.env[EnvKey.Stage] = prev;
    }
  });

  it("returns parsed config on valid JSON", () => {
    const parsed = parseStepConfig(
      JSON.stringify({ provider: "openrouter", model: "anthropic/claude-sonnet-4", params: { temperature: 0.2 } }),
      "script",
      "dev",
    );
    assert.deepEqual(parsed, {
      provider: "openrouter",
      model: "anthropic/claude-sonnet-4",
      params: { temperature: 0.2 },
    });
  });
});

describe("createOAuthState config validation", () => {
  it("throws ConfigError before writing state when GOOGLE_OAUTH_CLIENT_ID is missing", async () => {
    const prev = process.env[EnvKey.GoogleOAuthClientId];
    delete process.env[EnvKey.GoogleOAuthClientId];
    let sendCalled = false;
    const deps = {
      writeDoc: {
        send: async () => {
          sendCalled = true;
          return {};
        },
      },
      oauthStateTable: "oauth-state-table",
      apiBaseUrl: "https://example.com",
    } as object as InsightsWriteDeps;

    try {
      let caught: Error | undefined;
      try {
        await createOAuthState(deps, "ch-1");
      } catch (err: unknown) {
        if (err instanceof Error) caught = err;
      }
      assert.ok(caught instanceof ConfigError);
      assert.match(caught.message, /GOOGLE_OAUTH_CLIENT_ID/);
      assert.equal(sendCalled, false);
    } finally {
      if (prev === undefined) delete process.env[EnvKey.GoogleOAuthClientId];
      else process.env[EnvKey.GoogleOAuthClientId] = prev;
    }
  });

  it("throws ConfigError before writing state when INSIGHTS_API_URL is missing", async () => {
    const prevClientId = process.env[EnvKey.GoogleOAuthClientId];
    const prevApiUrl = process.env[EnvKey.InsightsApiUrl];
    process.env[EnvKey.GoogleOAuthClientId] = "client-id-123";
    delete process.env[EnvKey.InsightsApiUrl];
    let sendCalled = false;
    const deps = {
      writeDoc: {
        send: async () => {
          sendCalled = true;
          return {};
        },
      },
      oauthStateTable: "oauth-state-table",
    } as object as InsightsWriteDeps;

    try {
      let caught: Error | undefined;
      try {
        await createOAuthState(deps, "ch-1");
      } catch (err: unknown) {
        if (err instanceof Error) caught = err;
      }
      assert.ok(caught instanceof ConfigError);
      assert.match(caught.message, /INSIGHTS_API_URL/);
      assert.equal(sendCalled, false);
    } finally {
      if (prevClientId === undefined) delete process.env[EnvKey.GoogleOAuthClientId];
      else process.env[EnvKey.GoogleOAuthClientId] = prevClientId;
      if (prevApiUrl === undefined) delete process.env[EnvKey.InsightsApiUrl];
      else process.env[EnvKey.InsightsApiUrl] = prevApiUrl;
    }
  });
});
