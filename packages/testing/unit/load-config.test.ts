// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Config loader and typed error under test
import { ConfigError, loadConfig } from "@vf/shared";

// Step config parser under test
import { parseStepConfig } from "@vf/production/infrastructure/build-ops";

// Insights OAuth state creator under test
import { createOAuthState, type InsightsWriteDeps } from "@vf/insights/infrastructure/insights-write-repo";

describe("loadConfig", () => {
  it("throws one ConfigError naming all missing keys", () => {
    assert.throws(
      () =>
        loadConfig(
          { PRESENT_KEY: "secret-value" },
          {
            PRESENT_KEY: { required: true },
            MISSING_ONE: { required: true },
            MISSING_TWO: { required: true },
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.match(err.message, /MISSING_ONE/);
        assert.match(err.message, /MISSING_TWO/);
        assert.doesNotMatch(err.message, /secret-value/);
        assert.deepEqual(err.keys, ["MISSING_ONE", "MISSING_TWO"]);
        return true;
      },
    );
  });

  it("treats empty string as missing for required keys", () => {
    assert.throws(
      () =>
        loadConfig(
          { EMPTY_KEY: "", BLANK_KEY: "   " },
          {
            EMPTY_KEY: { required: true },
            BLANK_KEY: { required: true },
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.match(err.message, /EMPTY_KEY/);
        assert.match(err.message, /BLANK_KEY/);
        assert.deepEqual(err.keys, ["EMPTY_KEY", "BLANK_KEY"]);
        return true;
      },
    );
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
    assert.throws(
      () =>
        loadConfig(
          { API_KEY: sensitiveValue, TABLE_NAME: "" },
          {
            API_KEY: { required: true },
            TABLE_NAME: { required: true },
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.doesNotMatch(err.message, new RegExp(sensitiveValue));
        assert.match(err.message, /TABLE_NAME/);
        return true;
      },
    );
  });
});

describe("parseStepConfig", () => {
  it("throws ConfigError on malformed JSON", () => {
    assert.throws(
      () => parseStepConfig("{not valid json", "script"),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.match(err.message, /script/);
        return true;
      },
    );
  });

  it("throws ConfigError on missing model field", () => {
    assert.throws(
      () => parseStepConfig(JSON.stringify({ provider: "openrouter", params: {} }), "research"),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.match(err.message, /model/i);
        return true;
      },
    );
  });

  it("throws ConfigError on empty value when STAGE=live", () => {
    const prev = process.env.STAGE;
    process.env.STAGE = "live";
    try {
      assert.throws(
        () => parseStepConfig(undefined, "voice"),
        (err: unknown) => {
          assert.ok(err instanceof ConfigError);
          assert.match(err.message, /voice/);
          return true;
        },
      );
      assert.throws(
        () => parseStepConfig("", "voice"),
        (err: unknown) => err instanceof ConfigError,
      );
    } finally {
      if (prev === undefined) delete process.env.STAGE;
      else process.env.STAGE = prev;
    }
  });

  it("returns mock config on empty value when STAGE=dev", () => {
    const prev = process.env.STAGE;
    process.env.STAGE = "dev";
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
      if (prev === undefined) delete process.env.STAGE;
      else process.env.STAGE = prev;
    }
  });

  it("returns parsed config on valid JSON", () => {
    const parsed = parseStepConfig(
      JSON.stringify({ provider: "openrouter", model: "anthropic/claude-sonnet-4", params: { temperature: 0.2 } }),
      "script",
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
    const prev = process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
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
    } as unknown as InsightsWriteDeps;

    try {
      await assert.rejects(
        () => createOAuthState(deps, "ch-1"),
        (err: unknown) => {
          assert.ok(err instanceof ConfigError);
          assert.match(err.message, /GOOGLE_OAUTH_CLIENT_ID/);
          return true;
        },
      );
      assert.equal(sendCalled, false);
    } finally {
      if (prev === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
      else process.env.GOOGLE_OAUTH_CLIENT_ID = prev;
    }
  });

  it("throws ConfigError before writing state when INSIGHTS_API_URL is missing", async () => {
    const prevClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const prevApiUrl = process.env.INSIGHTS_API_URL;
    process.env.GOOGLE_OAUTH_CLIENT_ID = "client-id-123";
    delete process.env.INSIGHTS_API_URL;
    let sendCalled = false;
    const deps = {
      writeDoc: {
        send: async () => {
          sendCalled = true;
          return {};
        },
      },
      oauthStateTable: "oauth-state-table",
    } as unknown as InsightsWriteDeps;

    try {
      await assert.rejects(
        () => createOAuthState(deps, "ch-1"),
        (err: unknown) => {
          assert.ok(err instanceof ConfigError);
          assert.match(err.message, /INSIGHTS_API_URL/);
          return true;
        },
      );
      assert.equal(sendCalled, false);
    } finally {
      if (prevClientId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
      else process.env.GOOGLE_OAUTH_CLIENT_ID = prevClientId;
      if (prevApiUrl === undefined) delete process.env.INSIGHTS_API_URL;
      else process.env.INSIGHTS_API_URL = prevApiUrl;
    }
  });
});
