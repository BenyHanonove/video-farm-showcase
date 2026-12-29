// Node built-in test runner, assertions, and temp filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Subject under test
import {
  checkLayers,
  checkIacIam,
  checkCqrs,
  checkFileNaming,
  checkLambdaSdkInvoke,
} from "@vf/testing/pipeline/layerCheck.script";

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

  // Infra file of one service: imports, constants, and one function with the given permissions
  const HELPERS = `import { buildLambdaFunctionArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";`;
  const AWS = `import * as aws from "@pulumi/aws";`;
  const REGION = "const region = aws.getRegionOutput().region;";
  const LISTED = 'region.apply((r) => buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "channels", "internal")))';
  const invoke = (resources: string) => `[{ actions: ["lambda:InvokeFunction"], resources: ${resources} }]`;
  interface InfraParts {
    service?: string;
    imports?: string;
    params?: string;
    region?: string;
    target?: string;
    extra?: string;
    name?: string;
    handler?: string;
    config?: string;
    permissions?: string;
  }
  const checkInfra = (parts: InfraParts): string[] => {
    let found: string[] = [];
    withTempRepo((dir) => {
      writeFixture(
        dir,
        `services/${parts.service ?? "ai"}/infra/layers.infrastructure.ts`,
        `${parts.imports ?? `${AWS}\n${HELPERS}`}
export function createLayers(${parts.params ?? "stage: Stage, accountId: string"}) {
  ${parts.region ?? REGION}
  ${parts.target ?? `const targetArn = ${LISTED};`}
  ${parts.extra ?? ""}
  new sst.aws.Function("${parts.name ?? "AiInfrastructure"}", {
    handler: "${parts.handler ?? "infrastructure/index.handler"}",
    ${parts.config ?? `permissions: ${parts.permissions ?? invoke("[targetArn]")},`}
  });
}
// The stage may also be a parameter of other functions in the file
export function createAlarms(stage: Stage) { return stage; }`,
      );
      found = checkIacIam(dir);
    });
    return found;
  };
  const assertRejected = (cases: Record<string, InfraParts>) => {
    for (const [name, parts] of Object.entries(cases)) assert.notEqual(checkInfra(parts).length, 0, name);
  };

  it("lets infrastructure and internal functions invoke what SERVICE_CALLS lists for their service", () => {
    assert.deepEqual(checkInfra({}), []);
    assert.deepEqual(checkInfra({ name: "AiInternal", handler: "internal/internal.handler.handler" }), []);
  });

  it("rejects any other invoke target", () => {
    const target = (text: string): InfraParts => ({ target: `const targetArn = ${text};` });
    assertRejected({
      "not a listed caller": { service: "core" },
      "function that is not listed": target(LISTED.replace('"internal"', '"api"')),
      "function listed for other callers": target(LISTED.replace('"channels", "internal"', '"account", "openrouterkey"')),
      "plain name": target('"vf-channels-*"'),
      "added wildcard": target(`${LISTED} + "*"`),
      "own layer": { permissions: invoke("[targetArn, appFn.arn]") },
      "wildcard": { permissions: invoke('["*"]') },
      "no resources": { permissions: invoke("[]") },
      "resources that cannot be read": { permissions: invoke("targets") },
    });
  });

  it("rejects a listed target that can hold another value", () => {
    assertRejected({
      "reassigned let": { target: `let targetArn = ${LISTED}; targetArn = "*";` },
      "let": { target: `let targetArn = ${LISTED};` },
      "shadowing parameter": { extra: 'const make = (targetArn: string) => targetArn; make("*");' },
      "shadowing destructuring": { extra: 'const make = ({ arn: targetArn }: { arn: string }) => targetArn; make({ arn: "*" });' },
      "shadowing function": { extra: 'function targetArn() { return "*"; }' },
    });
  });

  it("rejects a listed target built with anything but the real helpers and values", () => {
    const runtimeOnly = `${AWS}\nimport type { Stage } from "@vf/shared";\nimport { serviceFunctionName } from "@vf/runtime";`;
    const sharedOnly = `${AWS}\nimport { buildLambdaFunctionArn, type Stage } from "@vf/shared";`;
    assertRejected({
      "local ARN helper": { imports: `${runtimeOnly}\nconst buildLambdaFunctionArn = () => "*";` },
      "local name helper": { imports: `${sharedOnly}\nfunction serviceFunctionName() { return "*"; }` },
      "helper redeclared in the function": { extra: 'const buildLambdaFunctionArn = () => "*";' },
      "helper from elsewhere": { imports: `${runtimeOnly}\nimport { buildLambdaFunctionArn } from "@vf/ai/infra/x.infrastructure";` },
      "another export under the helper's name": { imports: `${runtimeOnly}\nimport { buildQueueArn as buildLambdaFunctionArn } from "@vf/shared";` },
      "local region": { region: 'const region = { apply: () => "*" };' },
      "local aws": { imports: `${HELPERS}\nconst aws = { getRegionOutput: () => ({ region: { apply: () => "*" } }) };` },
      "patched region": { extra: 'region.apply = () => "*";' },
      "local stage": { params: "accountId: string", extra: 'const stage = "*";' },
      "stage with a default": { params: 'accountId: string, stage: Stage = "*"' },
      "stage of another type": { params: "stage: string, accountId: string" },
      "local accountId": { params: "stage: Stage", extra: 'const accountId = "*";' },
      "reassigned accountId": { extra: 'accountId = "*";' },
      "reassigned stage": { extra: '[stage] = ["*"];' },
    });
  });

  it("rejects permissions that are not written out", () => {
    const statement = '{ actions: ["lambda:InvokeFunction"], resources: [targetArn] }';
    assertRejected({
      "spread override": { permissions: '[{ actions: ["lambda:InvokeFunction"], resources: [targetArn], ...{ resources: ["*"] } }]' },
      "second resources": { permissions: '[{ actions: ["lambda:InvokeFunction"], resources: [targetArn], "resources": ["*"] }]' },
      "computed key": { permissions: '[{ actions: ["lambda:InvokeFunction"], resources: [targetArn], ["resources"]: ["*"] }]' },
      "spread statements": { permissions: `[...[${statement}]]` },
      "variable": { extra: `const perms = [${statement}];`, permissions: "perms" },
      "shorthand": { extra: 'const permissions = [{ actions: ["lambda:InvokeFunction"], resources: ["*"] }];', config: "permissions," },
      "quoted key": { config: '"permissions": [{ actions: ["lambda:InvokeFunction"], resources: ["*"] }],' },
      "spread config": { extra: `const base = { permissions: ${invoke('["*"]')} };`, config: "...base," },
      "actions in a variable": { extra: 'const actions = ["lambda:InvokeFunction"];', permissions: '[{ actions: actions, resources: ["*"] }]' },
      "action built from parts": { permissions: '[{ actions: ["lambda:" + "InvokeFunction"], resources: ["*"] }]' },
    });
  });

  it("rejects a function config that is not written out", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "services/ai/infra/x.infrastructure.ts", 'const config = { handler: "x" };\nnew sst.aws.Function("AiInternal", config);');
      assert.equal(checkIacIam(dir).length, 1);
    });
  });

  it("allows conditions, but not on an invoke statement", () => {
    const conditions = 'conditions: [{ test: "StringEquals", variable: "aws:x", values: ["y"] }]';
    assert.deepEqual(checkInfra({ permissions: `[{ actions: ["s3:ListBucket"], resources: ["*"], ${conditions} }]` }), []);
    assertRejected({
      "invoke with conditions": { permissions: `[{ actions: ["lambda:InvokeFunction"], resources: [targetArn], ${conditions} }]` },
      "another key": { permissions: '[{ actions: ["s3:ListBucket"], resources: ["*"], effect: "deny" }]' },
    });
  });

  it("rejects wildcard and other lambda actions in every layer", () => {
    const names: Array<[string, string]> = [
      ["AiInfrastructure", "infrastructure/index.handler"],
      ["AiInternal", "internal/internal.handler.handler"],
      ["AiApplication", "application/index.handler"],
      ["AiApi", "api/index.handler"],
    ];
    for (const [name, handler] of names) {
      for (const action of ["lambda:*", "lambda:Invoke*", "lambda:invokefunction", "lambda:InvokeAsync", "*", "l*:InvokeFunction"]) {
        assertRejected({ [`${name} ${action}`]: { name, handler, permissions: `[{ actions: ["${action}"], resources: ["*"] }]` } });
      }
    }
  });

  it("checks internal functions, also under another name", () => {
    const permissions = invoke("[infraFn.arn]");
    assertRejected({
      "AiInternal": { name: "AiInternal", handler: "internal/internal.handler.handler", permissions },
      "internal handler": { name: "AccountApiKey", handler: "internal/apiKey.handler.handler", permissions },
      "layer that cannot be told": { name: "AiExtra", handler: "extra/index.handler", permissions },
    });
    assert.deepEqual(
      checkInfra({ name: "AiInternal", handler: "internal/internal.handler.handler", permissions: '[{ actions: ["dynamodb:GetItem"], resources: [table.arn] }]' }),
      [],
    );
  });

  it("rejects videos infrastructure Lambda invoking render-request (state machine only)", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/videos/infra/layers.infrastructure.ts",
        `import * as aws from "@pulumi/aws";
import { buildLambdaFunctionArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";
export function make(stage: Stage, accountId: string) {
  const region = aws.getRegionOutput().region;
  const renderRequestArn = region.apply((r) => buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "render", "request")));
  return new sst.aws.Function("VideosInfrastructure", {
    handler: "infrastructure/index.handler",
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [renderRequestArn] }],
  });
}`,
      );
      const violations = checkIacIam(dir);
      assert.equal(violations.length, 1);
      assert.match(violations[0]!, /VideosInfrastructure/);
    });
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

describe("layer-check Lambda SDK InvokeCommand rules", () => {
  it("allows InvokeCommand inside packages/runtime", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "packages/runtime/src/lambda/src/lambdaInvoker.client.ts",
        `import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";\nexport const send = (c: LambdaClient) => c.send(new InvokeCommand({ FunctionName: "x" }));`,
      );
      assert.deepEqual(checkLambdaSdkInvoke(dir), []);
    });
  });

  it("rejects InvokeCommand in any service file outside @vf/runtime (including handlers and workers)", () => {
    withTempRepo((dir) => {
      writeFixture(
        dir,
        "services/channels/infrastructure/direct.ops.ts",
        `import { InvokeCommand } from "@aws-sdk/client-lambda";\nexport { InvokeCommand };`,
      );
      writeFixture(
        dir,
        "services/videos/internal/direct.handler.ts",
        `import { InvokeCommand as RunFn } from "@aws-sdk/client-lambda";\nexport { RunFn };`,
      );
      writeFixture(
        dir,
        "services/render/worker/direct.helper.ts",
        `import * as lambdaSdk from "@aws-sdk/client-lambda";\nexport const x = new lambdaSdk.InvokeCommand({ FunctionName: "x" });`,
      );
      const violations = checkLambdaSdkInvoke(dir);
      assert.equal(violations.length, 3);
      assert.ok(violations.some((v) => v.includes("services/channels/infrastructure/direct.ops.ts")));
      assert.ok(violations.some((v) => v.includes("services/videos/internal/direct.handler.ts")));
      assert.ok(violations.some((v) => v.includes("services/render/worker/direct.helper.ts")));
    });
  });
});
