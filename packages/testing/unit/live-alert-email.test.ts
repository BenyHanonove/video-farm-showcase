// Node built-in test runner, assertions, and child process helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Values that must never reach the output of the print mode
const OTHER_VALUES = ["owner@vf.test", "Abcdefgh1234", "test-key", "vendor/chat"];

// Run the CLI in print mode with the given LIVE_ENV and no AWS configuration
function printAlertEmail(lines: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/syncLiveConfig/index.ts", "--print-alert-email"],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: { PATH: process.env["PATH"], LIVE_ENV: lines.join("\r\n") },
    },
  );
}

const OTHER_LINES = [
  "VF_EMAIL=owner@vf.test",
  "VF_PASSWORD=Abcdefgh1234",
  "OPENROUTER_API_KEY=test-key",
  "CHAT_MODEL=vendor/chat",
];

describe("syncLiveConfig --print-alert-email", () => {
  it("prints only the ALERT_EMAIL line", () => {
    const run = printAlertEmail([...OTHER_LINES, 'ALERT_EMAIL="alerts@vf.test"']);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "ALERT_EMAIL=alerts@vf.test\n");
    assert.equal(run.stderr, "");
  });

  // Anything on stdout would be appended to $GITHUB_ENV, so failures must leave it empty
  for (const [label, line] of [
    ["missing", ""],
    ["a placeholder", "ALERT_EMAIL=you@example.com"],
    ["not an email", "ALERT_EMAIL=not-an-email"],
    ["split by a carriage return", "ALERT_EMAIL=a@vf.test\rINJECTED=1"],
  ] as const) {
    it(`fails with empty stdout when ALERT_EMAIL is ${label}`, () => {
      const run = printAlertEmail([...OTHER_LINES, line]);
      assert.equal(run.status, 1);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, /ALERT_EMAIL/);
      for (const value of [...OTHER_VALUES, "not-an-email", "INJECTED"]) {
        assert.equal(run.stderr.includes(value), false);
      }
    });
  }
});
