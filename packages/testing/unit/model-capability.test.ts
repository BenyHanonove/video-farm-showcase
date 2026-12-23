// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared capability enum, step mapping, and model steps
import {
  capabilityForStep,
  MODEL_CAPABILITIES,
  MODEL_STEP_VALUES,
  ModelCapability,
} from "@vf/shared";

describe("model capabilities", () => {
  it("every MODEL_STEP_VALUES entry belongs to exactly one capability", () => {
    for (const step of MODEL_STEP_VALUES) {
      const owners = Object.values(ModelCapability).filter((capability) =>
        MODEL_CAPABILITIES[capability].steps.some((candidate) => candidate === step),
      );
      assert.equal(owners.length, 1, `step ${step} has ${owners.length} capabilities`);
    }
  });

  it("maps steps to their capability", () => {
    assert.equal(capabilityForStep("voice"), "speech");
    assert.equal(capabilityForStep("thumbnail"), "image");
    assert.equal(capabilityForStep("script"), "text");
  });
});
