// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// AWS SDK commands for fake clients
import { InvokeCommand } from "@aws-sdk/client-lambda";

// Shared helpers
import { err, ok, type LayerResponse } from "@vf/shared";

// Code under test
import { type BuildDeps } from "@vf/videos/infrastructure/build/build.ops";
import { buildScript } from "@vf/videos/infrastructure/build/script.ops";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function makeDeps(keyReply: LayerResponse<{ apiKey: string }>): BuildDeps {
  return {
    doc: {} as BuildDeps["doc"],
    s3: {} as BuildDeps["s3"],
    ssm: {} as BuildDeps["ssm"],
    sfn: {} as BuildDeps["sfn"],
    events: {} as BuildDeps["events"],
    lambda: {
      async send(cmd: object) {
        if (!(cmd instanceof InvokeCommand)) throw new Error("unexpected lambda command");
        const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string };
        const respond = (res: object) => ({ Payload: Buffer.from(JSON.stringify(res), "utf8") });
        if (body.op === "ai.resolve") {
          return respond(ok({ model: { provider: "openrouter", model: "m", params: {} } }));
        }
        if (body.op === "secret.openRouterKey") {
          return respond(keyReply);
        }
        return respond(err("Upstream", `unexpected op ${body.op}`));
      },
    },
    stage: "dev",
    ownerId: "owner-1",
    videoTable: "v",
    assetsBucket: "b",
    busName: "bus",
    stateMachineArn: "arn",
    providersFactory: (() => {
      throw new Error("provider should not be reached in these tests");
    }) as BuildDeps["providersFactory"],
  };
}

describe("provider key resolution (videos)", () => {
  it("an Upstream error from account returns Upstream without leaking parameter names", async () => {
    const deps = makeDeps(err("Upstream", "OpenRouter API key is not configured for this stage"));
    const res = await buildScript(deps, { channelId: "c1", videoId: "v1" }, { requestId: "r", ownerId: "o", stage: "dev" });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.equal(res.error.message.includes("/vf/"), false);
    }
  });

  it("no videos file reads OPENROUTER_API_KEY from the environment", () => {
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".sst") continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith(".ts") && /process\.env\.OPENROUTER_API_KEY|EnvKey\.OpenRouterApiKey/.test(readFileSync(full, "utf8"))) {
          hits.push(full);
        }
      }
    };
    walk(join(REPO_ROOT, "services", "videos"));
    assert.deepEqual(hits, []);
  });
});
