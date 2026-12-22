// SST reports a held state lock with one of these two messages
const LOCK_MESSAGE = /concurrent update (was )?detected/i;

// An interrupted deploy can leave resources in AWS that SST state does not record
const STALE_STATE_MESSAGE = /index which already exists/i;

// Deploy once; in CI, recover from an interrupted deploy and retry a single time
export async function deployWithUnlock({ stage, isCi, run }) {
  let output = "";
  const ok = await run(["deploy", "--stage", stage], (text) => {
    output += text;
  });
  const locked = LOCK_MESSAGE.test(output);
  if (ok || !isCi || !(locked || STALE_STATE_MESSAGE.test(output))) return ok;

  // Safe in CI: the deploy workflow's concurrency group allows one run at a time
  if (locked) {
    console.log(`[Unlock] State is locked, running sst unlock for ${stage}...`);
    if (!(await run(["unlock", "--stage", stage], () => {}))) return false;
  }
  console.log(`[Refresh] Syncing SST state with AWS for ${stage} before retrying...`);
  if (!(await run(["refresh", "--stage", stage], () => {}))) return false;
  return run(["deploy", "--stage", stage], () => {});
}
