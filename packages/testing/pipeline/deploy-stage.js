// Node built-ins for path checks and process lifecycle
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Shared pipeline logger
import { runLogged } from "./run-logger.js";

// Unlock-and-retry for a leftover SST state lock
import { deployWithUnlock } from "./sstLock.helper.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..", "..");

// Fixed deployment order required by SSM cross-service dependencies
export const SERVICE_ORDER = ["core", "account", "ai", "styles", "channels", "pitches", "videos", "render", "youtube"];

// Ensure only dev or live stages can be deployed
export function validateStage(stage) {
  if (stage !== "dev" && stage !== "live") {
    throw new Error(`Invalid stage "${stage}". Only "dev" or "live" may be deployed.`);
  }
  return stage;
}

// Deploy every implemented service for the requested stage in order
export async function deployStage(stage) {
  validateStage(stage);

  for (const service of SERVICE_ORDER) {
    const serviceDir = join(repoRoot, "services", service);
    const configFile = join(serviceDir, "sst.config.ts");
    if (!existsSync(configFile)) {
      console.log(`[Skip] services/${service} (no sst.config.ts yet)`);
      continue;
    }

    console.log(`\n▶ [Deploy:${stage}] services/${service}...`);
    const ok = await deployWithUnlock({
      stage,
      isCi: Boolean(process.env.CI),
      run: (args, onOutput) =>
        runLogged(`deploy-${stage}`, service, "npx", ["sst", ...args], { cwd: serviceDir, onOutput }),
    });
    if (!ok) {
      console.error(`[Fail] Deploy failed for services/${service} (${stage}).`);
      return false;
    }
    console.log(`[Success] services/${service} deployed to ${stage}.`);
  }

  return true;
}

// CLI entry point
const isMain = process.argv[1]?.endsWith("deploy-stage.js");
if (isMain) {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : "";
  deployStage(stage)
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
