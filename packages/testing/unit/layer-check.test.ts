// Node built-in test runner, assertions, and temp filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Subject under test
import { checkLayers, checkIacIam } from "@vf/testing/pipeline/layer-check";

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

  it("allows zod in shared, domain, api, and infrastructure", () => {
    withTempRepo((dir) => {
      writeFixture(dir, "packages/shared/src/dto.ts", `import { z } from "zod";\nexport { z };`);
      writeFixture(dir, "services/channels/domain/schema.ts", `import { z } from "zod";\nexport { z };`);
      writeFixture(dir, "services/channels/api/dto.ts", `import { z } from "zod";\nexport { z };`);
      writeFixture(dir, "services/channels/infrastructure/schema.ts", `import { z } from "zod";\nexport { z };`);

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
});
