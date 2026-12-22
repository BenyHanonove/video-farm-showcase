// SST reports a held state lock with one of these two messages
const LOCK_MESSAGE = /concurrent update (was )?detected/i;

// Deploy once; in CI, clear a leftover lock and retry a single time
export async function deployWithUnlock({ stage, isCi, run }) {
  let output = "";
  const ok = await run(["deploy", "--stage", stage], (text) => {
    output += text;
  });
  if (ok || !isCi || !LOCK_MESSAGE.test(output)) return ok;

  // Safe in CI: the deploy workflow's concurrency group allows one run at a time
  console.log(`[Unlock] State is locked, running sst unlock for ${stage} and retrying...`);
  const unlocked = await run(["unlock", "--stage", stage], () => {});
  if (!unlocked) return false;
  return run(["deploy", "--stage", stage], () => {});
}
