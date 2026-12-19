import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const unitDir = join(__dirname, "..", "unit");

async function main() {
  if (!existsSync(unitDir)) {
    console.log("No unit test directory found.");
    process.exit(0);
  }

  const files = (await readdir(unitDir))
    .filter((f) => f.endsWith(".test.ts") || f.endsWith(".test.js"))
    .sort()
    .map((f) => join(unitDir, f));

  if (files.length === 0) {
    console.log("No unit test files found.");
    process.exit(0);
  }

  const res = spawnSync("npx", ["tsx", "--test", ...files], {
    stdio: "inherit",
    shell: false,
  });

  process.exit(res.status ?? 1);
}

main();
