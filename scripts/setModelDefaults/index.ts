// Node built-ins for reading JSON files and CLI entry detection
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// External AWS SSM SDK client
import { PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys, JSON parser, and stage/model types
import {
  EnvKey,
  parseJsonValue,
  type ModelStep,
  type ModelStepConfig,
  type Stage,
} from "@vf/shared";

// Core model defaults validator and shared CLI helpers
import {
  MODEL_STEPS,
  validateDefaults,
} from "@vf/core/infra/defaultModels.infrastructure";
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";

// Parse required --file <path.json> CLI flag
function parseFileArg(argv: readonly string[] = process.argv): string {
  const idx = argv.indexOf("--file");
  const filePath = idx >= 0 ? argv[idx + 1] : undefined;
  if (!filePath) {
    throw new Error("Missing required flag: --file <path.json>");
  }
  return filePath;
}

// Write validated model defaults to /vf/<stage>/defaults/<step> in SSM
export async function writeModelDefaults(
  ssm: Pick<SSMClient, "send">,
  stage: Stage,
  defaults: Record<ModelStep, ModelStepConfig>,
): Promise<void> {
  for (const step of MODEL_STEPS) {
    const config = defaults[step];
    await ssm.send(
      new PutParameterCommand({
        Name: `/vf/${stage}/defaults/${step}`,
        Type: "String",
        Value: JSON.stringify(config),
        Overwrite: true,
      }),
    );
  }
}

// Validate a JSON defaults file and write all 11 step parameters to SSM
async function runSetModelDefaults(): Promise<void> {
  const stage = parseStageArg();
  const filePath = parseFileArg();
  const region = process.env[EnvKey.AwsRegion] || "eu-west-1";

  const rawText = readFileSync(filePath, "utf8");
  const parsed = parseJsonValue(rawText);
  const validated = validateDefaults(parsed, stage);

  const ssm = new SSMClient({ region });
  await writeModelDefaults(ssm, stage, validated);

  // Print aligned summary table of written step defaults
  process.stdout.write(`Updated /vf/${stage}/defaults/* in ${region}:\n`);
  process.stdout.write(`${"STEP".padEnd(14)}${"PROVIDER".padEnd(14)}MODEL\n`);
  for (const step of MODEL_STEPS) {
    const cfg = validated[step];
    process.stdout.write(`${step.padEnd(14)}${cfg.provider.padEnd(14)}${cfg.model}\n`);
  }
}

// CLI entry point (guarded so unit tests can import helpers safely)
const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runScriptMain(runSetModelDefaults);
}
