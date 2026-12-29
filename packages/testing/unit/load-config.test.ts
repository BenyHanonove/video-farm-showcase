// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Config loader and typed error under test
import { ConfigError, loadConfig } from "@vf/shared";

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

describe("createOAuthState config validation", () => {
  it("returns Upstream before writing state when SSM Google OAuth client id is missing in fixture mode", async () => {
    let sendCalled = false;
    const deps = {
      writeDoc: {
        send: async () => {
          sendCalled = true;
          return {};
        },
      },
      oauthStateTable: "oauth-state-table",
      fixtureMode: true,
      readParam: async () => undefined,
    } as object as InsightsWriteDeps;

    const res = await createOAuthState(
      deps,
      { channelId: "ch-1", redirectUri: "https://example.com/youtube/oauth/callback" },
      { ownerId: "owner-1", stage: "dev" },
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.match(res.error.message, /\/vf\/dev\/google\/oauth-client-id/);
    }
    assert.equal(sendCalled, false);
  });

  it("rejects empty redirectUri before writing state", async () => {
    let sendCalled = false;
    const deps = {
      writeDoc: {
        send: async () => {
          sendCalled = true;
          return {};
        },
      },
      oauthStateTable: "oauth-state-table",
      fixtureMode: true,
      readParam: async () => "client-id-123",
    } as object as InsightsWriteDeps;

    const res = await createOAuthState(
      deps,
      { channelId: "ch-1", redirectUri: "" },
      { ownerId: "owner-1", stage: "dev" },
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.match(res.error.message, /redirectUri/);
    }
    assert.equal(sendCalled, false);
  });
});
