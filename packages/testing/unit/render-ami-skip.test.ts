import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderSkipReason } from "@vf/testing/lifecycles/renderAmi.helper";

describe("renderSkipReason", () => {
  it("skips render lifecycles while no AMI is configured", () => {
    assert.match(String(renderSkipReason("unconfigured")), /\/vf\/dev\/render\/ami-id/);
  });

  it("runs them once an AMI id is set", () => {
    assert.equal(renderSkipReason("ami-0123456789abcdef0"), false);
  });
});
