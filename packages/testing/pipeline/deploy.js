// Node built-ins for interactive confirmation prompt
import { createInterface } from "node:readline";

// Pipeline step helpers
import { deployStage } from "./deploy-stage.js";
import { getRunDir, runLogged } from "./run-logger.js";

// Respect caller-provided AWS_PROFILE (or default credential chain in CI)
process.env.AWS_REGION ||= "eu-west-1";

// Print a clear visual header for each pipeline gate
function banner(text) {
  console.log("\n=======================================");
  console.log(`  ${text}`);
  console.log("=======================================");
}

// Require explicit human confirmation before deploying to live
function confirmLive() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question('\nType "live" to deploy to production (anything else aborts): ', (answer) => {
      rl.close();
      resolve(answer.trim() === "live");
    });
  });
}

// Local 6-gate pipeline mirroring .github/workflows/deploy.yml
async function main() {
  const startTime = Date.now();
  const runDir = getRunDir("video-farm-pipeline");

  // Gate 1: static checks
  banner("GATE 1/6: type-check, lint, layer-check, secret-scan");
  for (const script of ["type-check", "lint", "layer-check", "secret-scan"]) {
    if (!(await runLogged("checks", script, "npm", ["run", script]))) {
      console.error(`\n[Fail] ${script} failed. Pipeline aborted.`);
      process.exit(1);
    }
  }

  // Gate 2: unit tests
  banner("GATE 2/6: Unit tests");
  if (!(await runLogged("unit", "all", "npm", ["test"]))) {
    console.error("\n[Fail] Unit tests failed. Pipeline aborted — nothing deployed.");
    process.exit(1);
  }

  // Gate 3: deploy dev
  banner("GATE 3/6: Deploy all services to DEV");
  if (!(await deployStage("dev"))) {
    console.error("\n[Fail] DEV deploy failed. Pipeline aborted — live untouched.");
    process.exit(1);
  }

  // Gate 4: clean, seed, and run lifecycles on dev
  banner("GATE 4/6: clean:dev, seed:dev, test:e2e (dev)");
  if (!(await runLogged("dev", "clean-dev", "npm", ["run", "clean:dev"]))) {
    console.error("\n[Fail] clean:dev failed. Pipeline aborted — live untouched.");
    process.exit(1);
  }
  if (!(await runLogged("dev", "seed-dev", "npm", ["run", "seed:dev"]))) {
    console.error("\n[Fail] seed:dev failed. Pipeline aborted — live untouched.");
    process.exit(1);
  }
  if (!(await runLogged("dev", "e2e", "npm", ["run", "test:e2e", "--", "--stage", "dev"]))) {
    console.error("\n[Fail] E2E lifecycles failed on DEV. Pipeline aborted — live untouched.");
    process.exit(1);
  }

  // Gate 5: manual approval + deploy live
  banner("GATE 5/6: Approve & deploy all services to LIVE");
  const approved = await confirmLive();
  if (!approved) {
    console.log("\n[Aborted] Live deploy cancelled by user.");
    process.exit(1);
  }
  if (!(await deployStage("live"))) {
    console.error("\n[Fail] LIVE deploy failed.");
    process.exit(1);
  }

  // Gate 6: read-only live smoke check
  banner("GATE 6/6: Read-only smoke test on LIVE");
  if (!(await runLogged("live", "smoke", "npm", ["run", "test:smoke", "--", "--stage", "live"]))) {
    banner("WARNING: LIVE SMOKE FAILED — CHECK IMMEDIATELY");
    console.error(`Logs: ${runDir}`);
    process.exit(1);
  }

  const mins = ((Date.now() - startTime) / 60_000).toFixed(1);
  banner("PIPELINE COMPLETE");
  console.log(`All 6 gates passed in ${mins} min. Logs: ${runDir}`);
}

main();
