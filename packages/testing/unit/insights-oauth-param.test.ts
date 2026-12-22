import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

describe("dev Google OAuth client id placeholder", () => {
  // Fixture-mode linking still needs the parameter to exist; live must be set by the owner
  it("is created for dev only and never overwrites a later real value", () => {
    const src = readFileSync(join(process.cwd(), "services/insights/infra/layers.infrastructure.ts"), "utf8");
    assert.match(src, /if \(stage === "dev"\) \{\s*new aws\.ssm\.Parameter\(\s*"SsmDevGoogleOauthClientId"/);
    assert.match(src, /ignoreChanges: \["value"\]/);
  });
});
