// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SSM command type for inspecting sent input
import type { GetParameterCommand } from "@aws-sdk/client-ssm";

// Shared config error type
import { ConfigError } from "@vf/shared";

// Runtime secrets helpers under test
import {
  createCachedReader,
  createSsmSecureReader,
  openRouterKeyParam,
  resolveProviderKey,
} from "@vf/runtime";

describe("runtime secrets helper", () => {
  it("openRouterKeyParam builds the canonical stage parameter path", () => {
    assert.equal(openRouterKeyParam("dev"), "/vf/dev/openrouter/api-key");
    assert.equal(openRouterKeyParam("live"), "/vf/live/openrouter/api-key");
  });

  it("resolveProviderKey returns undefined for mock without calling reader", async () => {
    let calls = 0;
    const key = await resolveProviderKey("mock", "dev", async () => {
      calls += 1;
      return "should-not-be-read";
    });
    assert.equal(key, undefined);
    assert.equal(calls, 0);
  });

  it("resolveProviderKey reads openrouter key and createCachedReader caches within ttl and skips undefined", async () => {
    let clock = 1_000;
    let calls = 0;
    const rawRead = async (name: string): Promise<string | undefined> => {
      calls += 1;
      assert.equal(name, "/vf/dev/openrouter/api-key");
      return `key-v${calls}`;
    };

    const cached = createCachedReader(rawRead, { ttlMs: 300_000, now: () => clock });

    const first = await resolveProviderKey("openrouter", "dev", cached);
    const second = await resolveProviderKey("openrouter", "dev", cached);
    assert.equal(first, "key-v1");
    assert.equal(second, "key-v1");
    assert.equal(calls, 1);

    // Advance past TTL -> cache expires and re-reads
    clock += 300_000;
    const third = await resolveProviderKey("openrouter", "dev", cached);
    assert.equal(third, "key-v2");
    assert.equal(calls, 2);

    // Undefined results must never be cached
    let missCalls = 0;
    const cachedMiss = createCachedReader(
      async () => {
        missCalls += 1;
        return missCalls === 1 ? undefined : "recovered-key";
      },
      { ttlMs: 300_000, now: () => clock },
    );
    assert.equal(await cachedMiss("/vf/dev/openrouter/api-key"), undefined);
    assert.equal(await cachedMiss("/vf/dev/openrouter/api-key"), "recovered-key");
    assert.equal(missCalls, 2);
  });

  it("resolveProviderKey throws ConfigError on missing or empty key without leaking secret prefixes", async () => {
    for (const bad of [undefined, "", "   "]) {
      let caught: Error | undefined;
      try {
        await resolveProviderKey("openrouter", "live", async () => bad);
      } catch (e: unknown) {
        if (e instanceof Error) caught = e;
      }
      assert.ok(caught instanceof ConfigError, `expected ConfigError for ${String(bad)}`);
      assert.deepEqual(caught.keys, ["OPENROUTER_API_KEY"]);
      assert.match(caught.message, /\/vf\/live\/openrouter\/api-key/);
      assert.equal(caught.message.includes("sk-"), false);
    }
  });

  it("createSsmSecureReader sends WithDecryption: true, maps ParameterNotFound to undefined, and propagates other errors", async () => {
    const sentInputs: Array<{ Name?: string; WithDecryption?: boolean }> = [];
    const okReader = createSsmSecureReader({
      send: async (cmd: GetParameterCommand) => {
        sentInputs.push(cmd.input);
        return { Parameter: { Value: "decrypted-value" } };
      },
    });

    const val = await okReader("/vf/dev/openrouter/api-key");
    assert.equal(val, "decrypted-value");
    assert.deepEqual(sentInputs, [{ Name: "/vf/dev/openrouter/api-key", WithDecryption: true }]);

    const notFoundReader = createSsmSecureReader({
      send: async () => {
        throw Object.assign(new Error("not found"), { name: "ParameterNotFound" });
      },
    });
    assert.equal(await notFoundReader("/vf/dev/openrouter/api-key"), undefined);

    const accessDeniedReader = createSsmSecureReader({
      send: async () => {
        throw Object.assign(new Error("AccessDeniedException"), { name: "AccessDeniedException" });
      },
    });
    await assert.rejects(
      () => accessDeniedReader("/vf/dev/openrouter/api-key"),
      /AccessDeniedException/,
    );
  });
});
