// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// AWS SDK commands for fake clients
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { GetParameterCommand } from "@aws-sdk/client-ssm";

// Code under test
import { parseStepConfig, type BuildDeps } from "@vf/production/infrastructure/build/build.ops";
import { buildScript } from "@vf/production/infrastructure/build/script.ops";
import { ConfigError } from "@vf/shared";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function makeDeps(resolveKey: BuildDeps["resolveKey"], seenKeys: Array<string | undefined>): BuildDeps {
  return {
    doc: { send: async (cmd: object) => (cmd instanceof GetCommand ? { Item: undefined } : {}) } as object as BuildDeps["doc"],
    s3: { send: async () => ({}) } as object as BuildDeps["s3"],
    ssm: {
      send: async (cmd: object) => {
        if (cmd instanceof GetParameterCommand) return { Parameter: { Value: '{"provider":"openrouter","model":"m"}' } };
        return {};
      },
    } as object as BuildDeps["ssm"],
    sfn: {} as BuildDeps["sfn"],
    events: {} as BuildDeps["events"],
    stage: "dev",
    ownerId: "owner-1",
    userTables: { settings: "settings", catalog: "catalog" },
    promptTable: "prompts",
    resolveKey,
    videoTable: "v",
    channelTable: "c",
    modelTable: "m",
    pitchTable: "p",
    assetsBucket: "b",
    busName: "bus",
    stateMachineArn: "arn",
    providersFactory: ((_provider: string, key?: string) => {
      seenKeys.push(key);
      throw new Error("provider should not be reached in these tests");
    }) as BuildDeps["providersFactory"],
  };
}

describe("step config policy (H5 T2)", () => {
  it("refuses the mock provider on live and accepts it on dev", () => {
    assert.throws(() => parseStepConfig('{"provider":"mock","model":"mock"}', "script", "live"), ConfigError);
    assert.equal(parseStepConfig('{"provider":"mock","model":"mock"}', "script", "dev").provider, "mock");
  });

  it("refuses unknown providers and empty models", () => {
    assert.throws(() => parseStepConfig('{"provider":"other","model":"x"}', "script", "dev"), ConfigError);
    assert.throws(() => parseStepConfig('{"provider":"openrouter","model":"  "}', "script", "live"), ConfigError);
  });

  it("accepts openrouter on live", () => {
    assert.equal(parseStepConfig('{"provider":"openrouter","model":"m"}', "script", "live").model, "m");
  });
});

describe("provider key resolution (H5 T2)", () => {
  it("a ConfigError from resolveKey returns Upstream without leaking parameter names", async () => {
    const deps = makeDeps(async () => {
      throw new ConfigError("OpenRouter API key parameter /vf/dev/openrouter/api-key is missing", ["OPENROUTER_API_KEY"]);
    }, []);
    const res = await buildScript(deps, { channelId: "c1", videoId: "v1" }, { requestId: "r", ownerId: "o", stage: "dev" });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.equal(res.error.message.includes("/vf/"), false);
    }
  });

  it("no production file reads OPENROUTER_API_KEY from the environment", () => {
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".sst") continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith(".ts") && /process\.env\.OPENROUTER_API_KEY|EnvKey\.OpenRouterApiKey/.test(readFileSync(full, "utf8"))) {
          hits.push(full);
        }
      }
    };
    walk(join(REPO_ROOT, "services", "production"));
    assert.deepEqual(hits, []);
  });
});
