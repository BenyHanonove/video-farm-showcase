// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// MFA enrollment helper under test
import { buildOtpAuthUri } from "@vf/scripts/enrollMfa/index";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

describe("core auth MFA enrollment", () => {
  it("buildOtpAuthUri URL-encodes issuer, email, and secret", () => {
    const uri = buildOtpAuthUri({
      secret: "ABC",
      email: "a+b@x.com",
      issuer: "Video Farm",
    });
    assert.equal(
      uri,
      "otpauth://totp/Video%20Farm:a%2Bb%40x.com?secret=ABC&issuer=Video%20Farm",
    );
  });

  it("auth.infrastructure.ts sets admin_only account recovery and vf:stage tags", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/core/infra/auth.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /admin_only/);
    assert.match(src, /vf:stage/);
  });
});
