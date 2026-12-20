// Node built-in test runner, assertions, child process, and temp filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
      writeFileSync(join(dir, "leak1.ts"), `const k = "${"sk-or-" + "v1-" + "a".repeat(32)}";\n`, "utf8");
      writeFileSync(join(dir, "leak2.ts"), `const a = "${"AK" + "IA" + "1234567890ABCDEF"}";\n`, "utf8");
      writeFileSync(join(dir, "leak3.ts"), `const g = "${"GOCS" + "PX-" + "x".repeat(24)}";\n`, "utf8");
      writeFileSync(join(dir, "leak4.pem"), `${"-----BEGIN " + "PRIVATE KEY-----"}\n`, "utf8");

      const findings = scanSecrets(dir);
      assert.equal(findings.length, 4);
    });
  });

  it("detects AWS temporary keys, AWS secret access keys, GitHub tokens, Google tokens, and encrypted/DSA private keys", () => {
    const cases: Array<{ file: string; line: string; expectedLabel: RegExp }> = [
      {
        file: "aws-temp.ts",
        line: `const k = "${"AS" + "IA" + "1234567890ABCDEF"}";\n`,
        expectedLabel: /AWS temporary key/i,
      },
      {
        file: "aws-secret.ini",
        line: `${"aws_secret" + "_access_key"} = "${"A".repeat(40)}"\n`,
        expectedLabel: /AWS secret access key/i,
      },
      {
        file: "gh-classic.ts",
        line: `const t = "${"gh" + "p_" + "a".repeat(36)}";\n`,
        expectedLabel: /GitHub token/i,
      },
      {
        file: "gh-pat.ts",
        line: `const t = "${"github" + "_pat_" + "b".repeat(24)}";\n`,
        expectedLabel: /GitHub/i,
      },
      {
        file: "google-api.ts",
        line: `const k = "${"AI" + "za" + "c".repeat(35)}";\n`,
        expectedLabel: /Google API key/i,
      },
      {
        file: "google-access.ts",
        line: `const t = "${"ya" + "29." + "d".repeat(24)}";\n`,
        expectedLabel: /Google OAuth access token/i,
      },
      {
        file: "google-refresh.ts",
        line: `const t = "${"1/" + "/0" + "e".repeat(32)}";\n`,
        expectedLabel: /Google refresh token/i,
      },
      {
        file: "dsa.pem",
        line: `${"-----BEGIN " + "DSA PRIVATE KEY-----"}\n`,
        expectedLabel: /Private Key Block/i,
      },
      {
        file: "encrypted.pem",
        line: `${"-----BEGIN " + "ENCRYPTED PRIVATE KEY-----"}\n`,
        expectedLabel: /Private Key Block/i,
      },
    ];

    for (const c of cases) {
      withTempDir((dir) => {
        writeFileSync(join(dir, c.file), c.line, "utf8");
        const findings = scanSecrets(dir);
        assert.equal(findings.length, 1, `expected 1 finding for ${c.file}, got ${JSON.stringify(findings)}`);
        assert.match(findings[0]!, c.expectedLabel);
      });
    }
  });

  it("binary file with NUL bytes is skipped", () => {
    withTempDir((dir) => {
      const secretText = "AK" + "IA" + "1234567890ABCDEF";
      const binaryBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x00, 0x00]), Buffer.from(secretText, "utf8")]);
      writeFileSync(join(dir, "blob.dat"), binaryBuf);
      assert.deepEqual(scanSecrets(dir), []);
    });
  });

  it("symlinks are not followed", () => {
    withTempDir((outsideDir) => {
      writeFileSync(
        join(outsideDir, "outside.txt"),
        `const a = "${"AK" + "IA" + "1234567890ABCDEF"}";\n`,
        "utf8",
      );
      withTempDir((dir) => {
        symlinkSync(join(outsideDir, "outside.txt"), join(dir, "link.txt"));
        assert.deepEqual(scanSecrets(dir), []);
      });
    });
  });

  it("git-tracked files are scanned and gitignored files are not", () => {
    withTempDir((dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });

      writeFileSync(join(dir, ".gitignore"), ".env\n", "utf8");
      writeFileSync(join(dir, "leak.ts"), `const k = "${"gh" + "p_" + "a".repeat(36)}";\n`, "utf8");
      writeFileSync(join(dir, ".env"), `TOKEN=${"gh" + "p_" + "b".repeat(36)}\n`, "utf8");

      execFileSync("git", ["add", ".gitignore", "leak.ts"], { cwd: dir });
      execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });

      const findings = scanSecrets(dir);
      assert.equal(findings.length, 1, `expected only tracked leak.ts, got ${JSON.stringify(findings)}`);
      assert.match(findings[0]!, /^leak\.ts:1:/);
    });
  });
});
