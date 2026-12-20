// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// External AWS SSM command for fake client dispatch
import { GetParameterCommand } from "@aws-sdk/client-ssm";

// Shared JSON types
import type { JsonObject } from "@vf/shared";

// Model defaults validator and live smoke check under test
import {
  MODEL_STEPS,
  validateDefaults,
} from "@vf/core/infra/defaultModels.infrastructure";
import { assertLiveModelDefaults } from "@vf/testing/pipeline/smokeLive.script";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

// Build a complete 11-step defaults payload for a given provider and model
function makeAllSteps(provider: string, model: string): JsonObject {
  const out: JsonObject = {};
  for (const step of MODEL_STEPS) {
    out[step] = { provider, model, params: { temperature: 0.7 } };
  }
  return out;
}

describe("core model defaults validation", () => {
  it("accepts a valid 11-step mock defaults payload for dev", () => {
    const input = makeAllSteps("mock", "mock");
    const result = validateDefaults(input, "dev");

    assert.equal(Object.keys(result).length, 11);
    for (const step of MODEL_STEPS) {
      assert.equal(result[step].provider, "mock");
      assert.equal(result[step].model, "mock");
    }
  });

  it("rejects mock provider on live naming the first mock step", () => {
    const input = makeAllSteps("mock", "mock");
    assert.throws(
      () => validateDefaults(input, "live"),
      new RegExp(MODEL_STEPS[0]!),
    );
  });

  it("accepts a valid 11-step openrouter defaults payload for live", () => {
    const input = makeAllSteps("openrouter", "openai/gpt-4o-mini");
    const result = validateDefaults(input, "live");

    assert.equal(Object.keys(result).length, 11);
    for (const step of MODEL_STEPS) {
      assert.equal(result[step].provider, "openrouter");
      assert.equal(result[step].model, "openai/gpt-4o-mini");
      assert.deepEqual(result[step].params, { temperature: 0.7 });
    }
  });

  it("rejects non-object root, missing step, and unknown extra step", () => {
    assert.throws(() => validateDefaults(null, "dev"), /object/i);
    assert.throws(() => validateDefaults([], "dev"), /object/i);

    const missing = makeAllSteps("mock", "mock");
    delete missing["script"];
    assert.throws(() => validateDefaults(missing, "dev"), /script/);

    const extra = makeAllSteps("mock", "mock");
    extra["unknownStep"] = { provider: "mock", model: "mock", params: {} };
    assert.throws(() => validateDefaults(extra, "dev"), /unknownStep/);
  });

  it("rejects disallowed params keys, non-object params, empty model, and invalid provider", () => {
    const badParamKey = makeAllSteps("openrouter", "openai/gpt-4o-mini");
    badParamKey["bible"] = {
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      params: { model: "x" },
    };
    assert.throws(() => validateDefaults(badParamKey, "live"), /bible/);

    const arrayParams = makeAllSteps("openrouter", "openai/gpt-4o-mini");
    arrayParams["pitch"] = {
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      params: [],
    };
    assert.throws(() => validateDefaults(arrayParams, "live"), /pitch/);

    const emptyModel = makeAllSteps("openrouter", "openai/gpt-4o-mini");
    emptyModel["voice"] = {
      provider: "openrouter",
      model: "   ",
      params: {},
    };
    assert.throws(() => validateDefaults(emptyModel, "live"), /voice/);

    const badProvider = makeAllSteps("openrouter", "openai/gpt-4o-mini");
    badProvider["thumbnail"] = {
      provider: "gpt",
      model: "gpt-4o",
      params: {},
    };
    assert.throws(() => validateDefaults(badProvider, "live"), /thumbnail/);
  });

  it("defaults.infrastructure.ts imports MODEL_STEPS from defaultModels.infrastructure", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/core/infra/defaults.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /@vf\/core\/infra\/defaultModels\.infrastructure/);
    assert.match(src, /\bMODEL_STEPS\b/);
  });
});

describe("live smoke model defaults check", () => {
  it("fails when any /vf/live/defaults/<step> has provider mock", async () => {
    const fakeSsm = {
      send: async (cmd: GetParameterCommand) => {
        const name = cmd.input.Name ?? "";
        if (name.endsWith("/voice")) {
          return {
            Parameter: {
              Value: JSON.stringify({ provider: "mock", model: "mock", params: {} }),
            },
          };
        }
        return {
          Parameter: {
            Value: JSON.stringify({
              provider: "openrouter",
              model: "openai/gpt-4o-mini",
              params: {},
            }),
          },
        };
      },
    };

    await assert.rejects(() => assertLiveModelDefaults(fakeSsm as never), /voice/);
  });

  it("passes when all 11 /vf/live/defaults/<step> entries use openrouter", async () => {
    const fakeSsm = {
      send: async () => ({
        Parameter: {
          Value: JSON.stringify({
            provider: "openrouter",
            model: "openai/gpt-4o-mini",
            params: { temperature: 0.5 },
          }),
        },
      }),
    };

    await assertLiveModelDefaults(fakeSsm as never);
  });
});
