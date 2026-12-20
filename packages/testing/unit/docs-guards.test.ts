// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

function readDoc(relPath: string): string {
  return readFileSync(join(REPO_ROOT, relPath), "utf8");
}

describe("documentation security and operations guards", () => {
  it("README replaces sst secret OpenRouterApiKey with SSM SecureString and covers owner setup", () => {
    const readme = readDoc("README.md");

    assert.equal(
      readme.includes("sst secret set OpenRouterApiKey"),
      false,
      "README must not instruct using sst secret set OpenRouterApiKey",
    );
    assert.match(readme, /aws ssm put-parameter/);
    assert.match(readme, /\/vf\/<stage>\/openrouter\/api-key/);
    assert.match(readme, /--type SecureString/);
    assert.match(readme, /SNS[\s\S]*confirm/i);
    assert.match(readme, /OpenRouter[\s\S]*credit limit/i);
    assert.match(readme, /BUDGET_MONTHLY_USD/);
    assert.match(readme, /ALERT_EMAIL/);
    assert.match(readme, /scripts\/enrollMfa\/index\.ts/);
    assert.match(readme, /scripts\/setModelDefaults\/index\.ts/);
  });

  it("RUNBOOK documents Suspected Compromise with revokeOwner, refresh-token caveat, and key rotation", () => {
    const runbook = readDoc("docs/RUNBOOK.md");

    assert.match(runbook, /^## Suspected Compromise$/m);
    assert.match(runbook, /scripts\/revokeOwner\/index\.ts/);
    assert.match(runbook, /PreAuthentication/i);
    assert.match(runbook, /refresh token/i);
    assert.match(runbook, /\/vf\/<stage>\/openrouter\/api-key/);
    assert.match(runbook, /rotate/i);
  });

  it("specs 03-cicd.md and 04-data-and-events.md document decision D1 (SSM SecureString read by infrastructure Lambdas)", () => {
    for (const rel of [
      "docs/superpowers/specs/video-farm/03-cicd.md",
      "docs/superpowers/specs/video-farm/04-data-and-events.md",
    ]) {
      const text = readDoc(rel);
      assert.equal(
        text.includes("sst secret set OpenRouterApiKey"),
        false,
        `${rel} must not prescribe sst secret set OpenRouterApiKey`,
      );
      assert.match(text, /\/vf\/<stage>\/openrouter\/api-key/);
      assert.match(text, /SecureString/);
      assert.match(text, /infrastructure/i);
    }
  });
});
