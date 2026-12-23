// Node built-ins for bundling and checksum calculation
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Bundle services/production/worker/worker.handler.ts into dist/render-worker/main.mjs
const outDir = join(process.cwd(), "dist", "render-worker");
const outFile = join(outDir, "main.mjs");
mkdirSync(outDir, { recursive: true });

execFileSync(
  "npx",
  [
    "esbuild",
    "services/production/worker/worker.handler.ts",
    "--bundle",
    "--platform=node",
    "--format=esm",
    "--target=node24",
    // Bundled CommonJS dependencies (AWS SDK) need require() inside the ESM output
    "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    `--outfile=${outFile}`,
  ],
  { stdio: "inherit" },
);

const hash = createHash("sha256").update(readFileSync(outFile)).digest("hex");
process.stdout.write(`Built ${outFile}\nsha256: ${hash}\n`);
