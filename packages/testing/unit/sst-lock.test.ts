import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deployWithUnlock } from "@vf/testing/pipeline/sstLock.helper.js";

const LOCKED = "Concurrent update detected, run `sst unlock --stage=dev` to delete lock file and retry.";
const STALE = "api error ValidationException: Attempting to create an index which already exists";
const LOCKED_APP = "A concurrent update was detected on the app. Run `sst unlock` to remove the lock and try again.";

// Fake SST runner: replays one result per call and records the commands
function fakeRun(results: { ok: boolean; output?: string }[]) {
  const calls: string[] = [];
  const run = async (args: string[], onOutput: (text: string) => void): Promise<boolean> => {
    calls.push(args.join(" "));
    const next = results.shift() ?? { ok: false };
    onOutput(next.output ?? "");
    return next.ok;
  };
  return { calls, run };
}

describe("deployWithUnlock", () => {
  for (const message of [LOCKED, LOCKED_APP]) {
    it(`unlocks, refreshes and retries in CI on: ${message.slice(0, 30)}`, async () => {
      const { calls, run } = fakeRun([{ ok: false, output: message }, { ok: true }, { ok: true }, { ok: true }]);
      assert.equal(await deployWithUnlock({ stage: "dev", isCi: true, run }), true);
      assert.deepEqual(calls, ["deploy --stage dev", "unlock --stage dev", "refresh --stage dev", "deploy --stage dev"]);
    });
  }

  it("retries only once", async () => {
    const { calls, run } = fakeRun([{ ok: false, output: LOCKED }, { ok: true }, { ok: true }, { ok: false, output: LOCKED }]);
    assert.equal(await deployWithUnlock({ stage: "dev", isCi: true, run }), false);
    assert.equal(calls.length, 4);
  });

  it("does not retry when the unlock fails", async () => {
    const { calls, run } = fakeRun([{ ok: false, output: LOCKED }, { ok: false }]);
    assert.equal(await deployWithUnlock({ stage: "dev", isCi: true, run }), false);
    assert.equal(calls.length, 2);
  });

  it("refreshes without unlocking when state is stale", async () => {
    const { calls, run } = fakeRun([{ ok: false, output: STALE }, { ok: true }, { ok: true }]);
    assert.equal(await deployWithUnlock({ stage: "dev", isCi: true, run }), true);
    assert.deepEqual(calls, ["deploy --stage dev", "refresh --stage dev", "deploy --stage dev"]);
  });

  it("does not retry when the refresh fails", async () => {
    const { calls, run } = fakeRun([{ ok: false, output: STALE }, { ok: false }]);
    assert.equal(await deployWithUnlock({ stage: "dev", isCi: true, run }), false);
    assert.equal(calls.length, 2);
  });

  it("does not unlock for other failures", async () => {
    const { calls, run } = fakeRun([{ ok: false, output: "AccessDeniedException" }]);
    assert.equal(await deployWithUnlock({ stage: "dev", isCi: true, run }), false);
    assert.deepEqual(calls, ["deploy --stage dev"]);
  });

  it("never unlocks outside CI", async () => {
    const { calls, run } = fakeRun([{ ok: false, output: LOCKED }]);
    assert.equal(await deployWithUnlock({ stage: "dev", isCi: false, run }), false);
    assert.deepEqual(calls, ["deploy --stage dev"]);
  });
});
