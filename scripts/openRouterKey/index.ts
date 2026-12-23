// Node built-ins for the hidden terminal prompt
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

// External AWS SSM SDK client
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys, CLI helpers, and the key operations
import { EnvKey } from "@vf/shared";
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import { deleteOpenRouterKey, putOpenRouterKey } from "@vf/scripts/openRouterKey/src/openRouterKey.utils";

const USAGE = "Usage: npm run key -- <put|delete> --stage <dev|live> (never pass the key as an argument)";

// Read the key with terminal echo off
async function promptHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await new Promise<string>((resolve) => {
      rl.question(question, (answer) => {
        muted = false;
        process.stdout.write("\n");
        resolve(answer);
      });
      muted = true;
    });
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const [action, ...rest] = process.argv.slice(2);
  const validArgs = rest.length === 0 || (rest.length === 2 && rest[0] === "--stage");
  if ((action !== "put" && action !== "delete") || !validArgs) throw new Error(USAGE);

  const stage = parseStageArg();
  const ssm = new SSMClient({ region: process.env[EnvKey.AwsRegion] || "eu-west-1" });
  if (action === "put") {
    await putOpenRouterKey(ssm, stage, await promptHidden("OpenRouter API key (hidden): "));
    process.stdout.write(`Saved the OpenRouter key for ${stage}.\n`);
    return;
  }
  await deleteOpenRouterKey(ssm, stage);
  process.stdout.write(`Deleted the OpenRouter key for ${stage}.\n`);
}

runScriptMain(main);
