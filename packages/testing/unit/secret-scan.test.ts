// Node built-in test runner, assertions, and temp filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Subject under test
import { scanSecrets } from "@vf/testing/pipeline/secretScan.script";

// Execute callback inside an isolated temporary directory
function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "vf-secret-test-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("secret-scan", () => {
  it("passes on clean TypeScript files", () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, "clean.ts"), `export const keyName = "OpenRouterApiKey";\n`, "utf8");
      assert.deepEqual(scanSecrets(dir), []);
    });
  });

  it("detects OpenRouter, AWS, Google OAuth, and private key patterns", () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, "leak1.ts"), `const k = "sk-or-v1-${"a".repeat(32)}";\n`, "utf8");
      writeFileSync(join(dir, "leak2.ts"), `const a = "AKIA${"1234567890ABCDEF"}";\n`, "utf8");
      writeFileSync(join(dir, "leak3.ts"), `const g = "GOCSPX-${"x".repeat(24)}";\n`, "utf8");
      writeFileSync(join(dir, "leak4.pem"), `-----BEGIN PRIVATE KEY-----\n`, "utf8");

      const findings = scanSecrets(dir);
      assert.equal(findings.length, 4);
    });
  });
});
