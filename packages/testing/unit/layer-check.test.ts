// Node built-in test runner, assertions, and temp filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Subject under test
import { checkLayers, checkIacIam, checkCqrs, checkFileNaming } from "@vf/testing/pipeline/layerCheck.script";

// Execute callback inside an isolated temporary repo directory
function withTempRepo(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "vf-layer-test-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Write a fixture source file inside the temporary repo
function writeFixture(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

describe("layer-check import rules", () => {
  it("allows valid 4-layer imports", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/channels/domain/channel.ts", `import { newId } from "@vf/shared";\nexport const x = newId;`);
      writeFixture(dir, "services/channels/application/create.ts", `import type { x } from "../domain/channel.js";\nimport { ok } from "@vf/shared";\nexport const y = ok;`);
      writeFixture(dir, "services/channels/infrastructure/repo.ts", `import { DynamoDBClient } from "@aws-sdk/client-dynamodb";\nimport { ok } from "@vf/shared";\nexport { DynamoDBClient, ok };`);
      writeFixture(dir, "services/channels/api/handler.ts", `import { RolesGuard } from "@vf/runtime";\nimport { ok } from "@vf/shared";\nexport { RolesGuard, ok };`);
      writeFixture(dir, "services/channels/api/main.ts", `import { DynamoDBClient } from "@aws-sdk/client-dynamodb";\nexport { DynamoDBClient };`);

      assert.deepEqual(checkLayers(dir), []);
    });
  });

  it("rejects domain importing external packages or infrastructure", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/channels/domain/bad.ts", `import { DynamoDBClient } from "@aws-sdk/client-dynamodb";\nexport { DynamoDBClient };`);
      const violations = checkLayers(dir);
      assert.equal(violations.length, 1);
      assert.match(violations[0]!, /services\/channels\/domain\/bad\.ts/);
    });
  });

  it("rejects application importing infrastructure", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/channels/application/bad.ts", `import { repo } from "../infrastructure/repo.js";\nexport { repo };`);
      const violations = checkLayers(dir);
      assert.equal(violations.length, 1);
      assert.match(violations[0]!, /services\/channels\/application\/bad\.ts/);
    });
  });

  it("rejects api importing infrastructure", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/channels/api/bad.ts", `import { repo } from "../infrastructure/repo.js";\nexport { repo };`);
      const violations = checkLayers(dir);
      assert.equal(violations.length, 1);
      assert.match(violations[0]!, /services\/channels\/api\/bad\.ts/);
    });
  });

  it("rejects cross-service imports", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/pitches/domain/pitch.ts", `import { x } from "../../channels/domain/channel.js";\nexport { x };`);
      const violations = checkLayers(dir);
      assert.equal(violations.length, 1);
      assert.match(violations[0]!, /services\/pitches\/domain\/pitch\.ts/);
    });
  });

  it("treats internal/*.handler.ts as composition roots and allows nothing else in internal/", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/account/internal/key.handler.ts", `import { read } from "@vf/account/infrastructure/key/key.ops";\nexport { read };`);
      assert.deepEqual(checkLayers(dir), []);
      writeFixture(dir, "services/account/internal/key.ops.ts", `export const x = 1;`);
      writeFixture(dir, "services/account/application/bad.ts", `import { x } from "@vf/account/internal/key.handler";\nexport { x };`);
      assert.deepEqual(checkLayers(dir), [
        "services/account/application/bad.ts -> @vf/account/internal/key.handler",
        "services/account/internal/key.ops.ts -> <UNCLASSIFIED>",
      ]);
    });
  });

  it("allows zod in shared, domain, api, and infrastructure", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "packages/shared/src/dto.ts", `import { z } from "zod";\nexport { z };`);
      writeFixture(dir, "services/channels/domain/schema.ts", `import { z } from "zod";\nexport { z };`);
      writeFixture(dir, "services/channels/api/dto.ts", `import { z } from "zod";\nexport { z };`);
      writeFixture(dir, "services/channels/infrastructure/schema.ts", `import { z } from "zod";\nexport { z };`);

      assert.deepEqual(checkLayers(dir), []);
    });
  });

  it("allows @aws-sdk/client-ssm in packages/runtime", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "packages/runtime/src/secrets/src/secrets.helper.ts",
        `import { SSMClient } from "@aws-sdk/client-ssm";\nexport { SSMClient };`,
      );
      assert.deepEqual(checkLayers(dir), []);
    });
  });
});

describe("layer-check IaC IAM rules", () => {
  it("allows valid IAM call graph in sst.config.ts", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/sst.config.ts",
        `
const domainFn = new sst.aws.Function("ChannelsDomain", { handler: "domain/main.handler" });
const infraFn = new sst.aws.Function("ChannelsInfrastructure", {
  handler: "infrastructure/main.handler",
  permissions: [{ actions: ["dynamodb:GetItem"], resources: ["*"] }],
});
const appFn = new sst.aws.Function("ChannelsApplication", {
  handler: "application/main.handler",
  link: [infraFn, domainFn],
  permissions: [{ actions: ["lambda:InvokeFunction"], resources: [infraFn.arn, domainFn.arn] }],
});
const apiFn = new sst.aws.Function("ChannelsApi", {
  handler: "api/main.handler",
  link: [appFn],
  permissions: [{ actions: ["lambda:InvokeFunction"], resources: [appFn.arn] }],
});
`,
      );
      assert.deepEqual(checkIacIam(dir), []);
    });
  });

  it("rejects domain Lambda with permissions or api invoking infrastructure", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/sst.config.ts",
        `
const domainFn = new sst.aws.Function("ChannelsDomain", {
  handler: "domain/main.handler",
  permissions: [{ actions: ["dynamodb:GetItem"], resources: ["*"] }],
});
const apiFn = new sst.aws.Function("ChannelsApi", {
  handler: "api/main.handler",
  link: [infraFn],
  permissions: [{ actions: ["lambda:InvokeFunction"], resources: [infraFn.arn] }],
});
`,
      );
      const violations = checkIacIam(dir);
      assert.ok(violations.length >= 2);
      assert.ok(violations.some((v) => v.includes("ChannelsDomain")));
      assert.ok(violations.some((v) => v.includes("ChannelsApi")));
    });
  });

  it("lets infrastructure invoke only the functions SERVICE_CALLS lists for its service", () => {
    const check = (svc: string, statement: string, target: string): string[] => {
      let found: string[] = [];
      withTempRepo((dir) => {
        writeFixture(
          dir,
          `services/${svc}/infra/layers.infrastructure.ts`,
          `const targetArn = region.apply((r) => buildLambdaFunctionArn(r, accountId, ${target}));
const infraFn = new sst.aws.Function("XInfrastructure", { handler: "infrastructure/index.handler", permissions: [${statement}] });`,
        );
        found = checkIacIam(dir);
      });
      return found;
    };
    const invoke = (resources: string) => `{ actions: ["lambda:InvokeFunction"], resources: ${resources} }`;
    const listed = 'serviceFunctionName(stage, "channels", "internal")';
    assert.deepEqual(check("ai", invoke("[targetArn]"), listed), []);

    const rejected: Array<[string, string, string]> = [
      // Not a listed caller, an unlisted function, or a name that is not built from the list
      ["core", invoke("[targetArn]"), listed],
      ["ai", invoke("[targetArn]"), 'serviceFunctionName(stage, "channels", "api")'],
      ["ai", invoke("[targetArn]"), 'serviceFunctionName(stage, "account", "openrouterkey")'],
      ["ai", invoke("[targetArn]"), '"vf-channels-*"'],
      ["ai", invoke("[targetArn]"), `${listed} + "*"`],
      // Own layers, wildcards and lists that cannot be read
      ["ai", invoke("[targetArn, appFn.arn]"), listed],
      ["ai", invoke('["*"]'), listed],
      ["ai", invoke("[]"), listed],
      ["ai", invoke("targets"), listed],
      ["ai", '...[{ actions: ["lambda:InvokeFunction"], resources: [targetArn] }]', listed],
    ];
    for (const [svc, statement, target] of rejected) {
      assert.equal(check(svc, statement, target).length, 1, `${svc} ${statement} ${target}`);
    }
  });
});

describe("layer-check CQRS rules", () => {
  it("allows valid CQRS read/write separation", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/application/queries.ts",
        `import type { Invoker, RequestContext } from "@vf/shared";
export async function list(invoker: Invoker, ctx: RequestContext) {
  return invoker.call("infrastructure", "channelRepo.list", {}, ctx);
}`,
      );
      writeFixture(
        dir,
        "services/channels/infrastructure/channel-read-repo.ts",
        `import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoReadModel } from "@vf/runtime";
export { GetCommand, QueryCommand, DynamoReadModel };`,
      );
      writeFixture(
        dir,
        "services/channels/infrastructure/channel-write-repo.ts",
        `import { PutCommand, UpdateCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoWriteModel } from "@vf/runtime";
export { PutCommand, UpdateCommand, DeleteCommand, DynamoWriteModel };`,
      );
      writeFixture(
        dir,
        "services/channels/api/routes.ts",
        `export async function handle(invoker: { call: (...a: unknown[]) => Promise<unknown> }, method: string, path: string, ctx: unknown) {
  if (method === "GET" && path === "/channels") {
    return invoker.call("application", "channels.query.list", {}, ctx);
  }
  if (method === "POST" && path === "/channels") {
    return invoker.call("application", "channels.command.create", {}, ctx);
  }
}`,
      );
      assert.deepEqual(checkCqrs(dir), []);
    });
  });

  it("rejects queries.ts importing a write repo", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/application/queries.ts",
        `import { writeChannel } from "../infrastructure/channel-write-repo.js";
export { writeChannel };`,
      );
      const violations = checkCqrs(dir);
      assert.ok(violations.length >= 1);
      assert.ok(violations.some((v) => v.includes("CQRS violation")));
    });
  });

  it("rejects read-repo importing PutCommand or DynamoWriteModel", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/infrastructure/channel-read-repo.ts",
        `import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoWriteModel } from "@vf/runtime";
export { PutCommand, DynamoWriteModel };`,
      );
      const violations = checkCqrs(dir);
      assert.ok(violations.length >= 2);
      assert.ok(violations.every((v) => v.includes("CQRS violation")));
    });
  });

  it("rejects write-repo importing ScanCommand", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/infrastructure/channel-write-repo.ts",
        `import { ScanCommand } from "@aws-sdk/lib-dynamodb";
export { ScanCommand };`,
      );
      const violations = checkCqrs(dir);
      assert.equal(violations.length, 1);
      assert.ok(violations[0]!.includes("CQRS violation"));
    });
  });

  it("rejects routes.ts invoking a .command.* op inside a GET handler", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/api/routes.ts",
        `export async function handle(invoker: { call: (...a: unknown[]) => Promise<unknown> }, method: string, path: string, ctx: unknown) {
  if (method === "GET" && path === "/channels") {
    return invoker.call("application", "channels.command.create", {}, ctx);
  }
}`,
      );
      const violations = checkCqrs(dir);
      assert.equal(violations.length, 1);
      assert.ok(violations[0]!.includes("CQRS violation"));
    });
  });
});

describe("layer-check file naming rules", () => {
  it("allows index.ts, valid camelCase role suffixes, and exempt files", () => {
    const allowed = [
      "packages/shared/src/index.ts",
      "packages/shared/src/awsArn.helper.ts",
      "services/channels/infrastructure/channel.readRepo.ts",
      "services/channels/sst.config.ts",
      "services/channels/sst-env.d.ts",
      "packages/testing/unit/dto-validation.test.ts",
    ];
    assert.deepEqual(checkFileNaming(allowed), []);
  });

  it("rejects bare filename without role suffix", () => {
    const violations = checkFileNaming(["packages/shared/src/utils.ts"]);
    assert.equal(violations.length, 1);
    assert.match(violations[0]!, /packages\/shared\/src\/utils\.ts/);
  });

  it("rejects hyphenated filename", () => {
    const violations = checkFileNaming(["packages/shared/src/aws-arn.helper.ts"]);
    assert.equal(violations.length, 1);
    assert.match(violations[0]!, /packages\/shared\/src\/aws-arn\.helper\.ts/);
    assert.match(violations[0]!, /hyphen/i);
  });

  it("rejects unknown role suffix", () => {
    const violations = checkFileNaming(["packages/shared/src/foo.misc.ts"]);
    assert.equal(violations.length, 1);
    assert.match(violations[0]!, /packages\/shared\/src\/foo\.misc\.ts/);
    assert.match(violations[0]!, /\.misc/);
  });
});
