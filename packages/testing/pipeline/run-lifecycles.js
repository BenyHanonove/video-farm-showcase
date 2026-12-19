// Node built-ins for discovering and executing lifecycle tests
import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const lifecyclesDir = join(__dirname, "..", "lifecycles");

// Run all lifecycle test suites against the specified stage
async function main() {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : "dev";
  if (stage !== "dev") {
    console.error(`Refusing to run E2E lifecycles against stage "${stage}" (dev only).`);
    process.exit(1);
  }

  if (!existsSync(lifecyclesDir)) {
    console.log("No lifecycle tests directory yet (starts in T3).");
    process.exit(0);
  }

  const files = (await readdir(lifecyclesDir))
    .filter((f) => f.endsWith(".test.ts") || f.endsWith(".test.js"))
    .sort()
    .map((f) => join(lifecyclesDir, f));

  if (files.length === 0) {
    console.log("No lifecycle test files found (starts in T3).");
    process.exit(0);
  }

  // Run lifecycle files sequentially so ephemeral SSM allowed-emails edits never race
  for (const file of files) {
    const res = spawnSync("npx", ["tsx", "--test", file], {
      stdio: "inherit",
      shell: false,
      env: { ...process.env, STAGE: stage },
    });
    if ((res.status ?? 1) !== 0) {
      process.exit(res.status ?? 1);
    }
  }
  process.exit(0);
}

main();
