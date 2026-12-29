// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Service map, policy builders, and IAM simulation matrix builder
import { SERVICE_CALLS, SERVICE_NAMES, type ServiceName, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";
import { buildWorkerPolicy } from "@vf/render/infra/workerPolicy.infrastructure";
import { buildServiceBoundary } from "@vf/scripts/bootstrapCi/src/serviceBoundary.utils";
import type { IamPolicyDocument, IamPolicyStatement } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import {
  buildServiceIamSimulations,
  SERVICE_PRIMARY_TABLES,
} from "@vf/scripts/verifyServiceIam/index";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");
const ACCOUNT_ID = "123456789012";
const REGION = "eu-west-1";
const SKIP_DIRS = new Set(["node_modules", ".sst", "dist", ".git", ".worktrees"]);

// Recursively collect all TypeScript source files (excluding .d.ts) under a directory
function walkTs(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walkTs(full, out);
    } else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

const normalizeRel = (p: string): string => p.replace(/\\/g, "/");
const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const toList = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : [value].flat();

// Convert an IAM wildcard pattern (* and ?) into a RegExp
function iamPatternToRegex(pattern: string, caseInsensitive: boolean): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const wildcard = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${wildcard}$`, caseInsensitive ? "i" : "");
}

// Check whether an IAM policy document allows the given (action, resource) pair
function policyAllows(policy: IamPolicyDocument, action: string, resource: string): boolean {
  let allowed = false;
  for (const statement of policy.Statement) {
    const actions = toList(statement.Action);
    const resources = toList(statement.Resource);
    const actionMatch = actions.some((pat) => iamPatternToRegex(pat, true).test(action));
    const resourceMatch = resources.some((pat) => iamPatternToRegex(pat, false).test(resource));
    if (!actionMatch || !resourceMatch) continue;
    if (statement.Effect === "Deny") return false;
    if (statement.Effect === "Allow") allowed = true;
  }
  return allowed;
}

// Check that every Allow (action, resource) pair in a policy document is permitted by the owning service boundary
function findBoundaryViolations(
  policyName: string,
  policy: { Statement: ReadonlyArray<IamPolicyStatement> },
  boundary: IamPolicyDocument,
): string[] {
  const violations: string[] = [];
  for (const stmt of policy.Statement) {
    if (stmt.Effect !== "Allow") continue;
    const actions = toList(stmt.Action);
    const resources = toList(stmt.Resource);
    for (const action of actions) {
      for (const resource of resources) {
        if (!policyAllows(boundary, action, resource)) {
          violations.push(`${policyName}: boundary denies ${action} on ${resource}`);
        }
      }
    }
  }
  return violations;
}

describe("service static isolation", () => {
  for (const service of SERVICE_NAMES) {
    const serviceDir = join(REPO_ROOT, "services", service);
    const files = walkTs(serviceDir);
    const others = SERVICE_NAMES.filter((s) => s !== service);

    describe(service, () => {
      it("references no other service's /tables SSM parameter", () => {
        const violations: string[] = [];
        for (const file of files) {
          const rel = normalizeRel(relative(REPO_ROOT, file));
          const lines = readFileSync(file, "utf8").split("\n");
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!;
            for (const other of others) {
              const re = new RegExp(`/vf/(?:dev|live|\\$\\{[^}]+\\})/${other}/tables`);
              if (re.test(line)) {
                violations.push(`${rel}:${i + 1} references ${other} tables param: ${line.trim()}`);
              }
            }
          }
        }
        assert.deepEqual(violations, []);
      });

      it("references no other service's VF-<Other>- table name", () => {
        const violations: string[] = [];
        for (const file of files) {
          const rel = normalizeRel(relative(REPO_ROOT, file));
          const lines = readFileSync(file, "utf8").split("\n");
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!;
            for (const other of others) {
              const re = new RegExp(`VF-(?:Dev-|\\$\\{[^}]+\\}-)?${capitalize(other)}-`);
              if (re.test(line)) {
                violations.push(`${rel}:${i + 1} references ${other} table name: ${line.trim()}`);
              }
            }
          }
        }
        assert.deepEqual(violations, []);
      });

      it("imports no @vf/<other>/ module anywhere (including worker/, infra/, and sst.config.ts)", () => {
        const violations: string[] = [];
        for (const file of files) {
          const rel = normalizeRel(relative(REPO_ROOT, file));
          const lines = readFileSync(file, "utf8").split("\n");
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!;
            for (const other of others) {
              const re = new RegExp(`["'\`]@vf/${other}/`);
              if (re.test(line)) {
                violations.push(`${rel}:${i + 1} imports @vf/${other}/: ${line.trim()}`);
              }
            }
          }
        }
        assert.deepEqual(violations, []);
      });

      it("mentions vf-secrets only under services/account", () => {
        const violations: string[] = [];
        for (const file of files) {
          const rel = normalizeRel(relative(REPO_ROOT, file));
          const content = readFileSync(file, "utf8");
          if (service !== "account" && content.includes("vf-secrets")) {
            violations.push(`${rel} references vf-secrets`);
          }
        }
        assert.deepEqual(violations, []);
      });
    });
  }

  it("allows only videos state machine (not Lambda) to invoke render-request", () => {
    const videosInfraDir = join(REPO_ROOT, "services", "videos", "infra");
    const files = walkTs(videosInfraDir);
    for (const file of files) {
      const rel = normalizeRel(relative(REPO_ROOT, file));
      const content = readFileSync(file, "utf8");
      if (rel.endsWith("workflow.infrastructure.ts")) {
        assert.match(content, /renderRequestArn/);
      } else {
        assert.doesNotMatch(
          content,
          /renderRequestArn|serviceFunctionName\(stage,\s*"render",\s*"request"\)/,
          `${rel} must not reference render-request`,
        );
      }
    }
  });
});

describe("rendered policy evaluation against buildServiceBoundary", () => {
  for (const stage of ["dev", "live"] as const) {
    it(`render worker policy stays within render service boundary (${stage})`, () => {
      const renderBucket = `vf-${stage}-render-assets-${ACCOUNT_ID}`;
      const queueArn = `arn:aws:sqs:${REGION}:${ACCOUNT_ID}:vf-${stage}-render`;
      const jobTableArn = `arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/${stage === "live" ? "VF-Render-Job" : "VF-Dev-Render-Job"}`;
      const videosRenderFnArn = `arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${serviceFunctionName(stage, "videos", "render")}`;

      const policy = buildWorkerPolicy(renderBucket, queueArn, jobTableArn, videosRenderFnArn);
      const boundary = buildServiceBoundary(ACCOUNT_ID, REGION, "render");
      const violations = findBoundaryViolations(`buildWorkerPolicy(${stage})`, policy, boundary);
      assert.deepEqual(violations, []);

      // Ensure no wildcard lambda:InvokeFunction or cross-service table/bucket/secret access
      assert.equal(
        policyAllows(policy, "lambda:InvokeFunction", `arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:*`),
        false,
      );
      assert.equal(
        policyAllows(policy, "lambda:InvokeFunction", `arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${serviceFunctionName(stage, "channels", "internal")}`),
        false,
      );
      assert.equal(
        policyAllows(policy, "dynamodb:GetItem", `arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/${stage === "live" ? "VF-Videos-Video" : "VF-Dev-Videos-Video"}`),
        false,
      );
      assert.equal(
        policyAllows(policy, "s3:GetObject", `arn:aws:s3:::vf-${stage}-videos-assets-${ACCOUNT_ID}/x`),
        false,
      );
      assert.equal(
        policyAllows(policy, "ssm:GetParameter", `arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/vf-secrets/${stage}/users/u1/openrouter-key`),
        false,
      );
    });
  }

  it("boundary evaluator catches wildcard invoke, cross-service table/bucket, and secret violations", () => {
    const channelsBoundary = buildServiceBoundary(ACCOUNT_ID, REGION, "channels");
    const badPolicy: IamPolicyDocument = {
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["lambda:InvokeFunction"],
          Resource: [`arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:*`],
        },
        {
          Effect: "Allow",
          Action: ["dynamodb:GetItem"],
          Resource: [`arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/VF-Dev-Videos-Video`],
        },
        {
          Effect: "Allow",
          Action: ["s3:GetObject"],
          Resource: [`arn:aws:s3:::vf-dev-videos-assets-${ACCOUNT_ID}/secret`],
        },
        {
          Effect: "Allow",
          Action: ["ssm:GetParameter"],
          Resource: [`arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/vf-secrets/dev/users/u1/openrouter-key`],
        },
      ],
    };

    const violations = findBoundaryViolations("badPolicy", badPolicy, channelsBoundary);
    assert.equal(violations.length, 4);
  });

  it("every service boundary denies cross-service tables, buckets, secrets, and unlisted invokes", () => {
    const stages: readonly Stage[] = ["dev", "live"];
    for (const service of SERVICE_NAMES) {
      const boundary = buildServiceBoundary(ACCOUNT_ID, REGION, service);
      const others = SERVICE_NAMES.filter((s) => s !== service);

      for (const stage of stages) {
        for (const other of others) {
          const tableBase = SERVICE_PRIMARY_TABLES[other];
          if (tableBase) {
            const tableName = `${stage === "live" ? "VF" : "VF-Dev"}-${tableBase}`;
            assert.equal(
              policyAllows(boundary, "dynamodb:GetItem", `arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/${tableName}`),
              false,
              `${service} boundary must deny dynamodb:GetItem on ${tableName}`,
            );
          }

          const bucketArn = `arn:aws:s3:::vf-${stage}-${other}-assets-${ACCOUNT_ID}/item`;
          assert.equal(
            policyAllows(boundary, "s3:GetObject", bucketArn),
            false,
            `${service} boundary must deny s3:GetObject on ${other} bucket`,
          );
        }

        if (service !== "account") {
          assert.equal(
            policyAllows(
              boundary,
              "ssm:GetParameter",
              `arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/vf-secrets/${stage}/users/u1/openrouter-key`,
            ),
            false,
            `${service} boundary must deny vf-secrets`,
          );
        }

        for (const call of SERVICE_CALLS) {
          if (call.owner === service || call.callers.includes(service)) continue;
          const fnArn = `arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${serviceFunctionName(stage, call.owner, call.fn)}`;
          assert.equal(
            policyAllows(boundary, "lambda:InvokeFunction", fnArn),
            false,
            `${service} boundary must deny lambda:InvokeFunction on ${call.owner}-${call.fn}`,
          );
        }
      }
    }
  });
});

describe("verifyServiceIam simulation matrix", () => {
  const roleArns = Object.fromEntries(
    SERVICE_NAMES.map((svc) => [svc, `arn:aws:iam::${ACCOUNT_ID}:role/vf-dev-${svc}-infra-role`]),
  ) as Record<ServiceName, string>;

  for (const stage of ["dev", "live"] as const) {
    it(`builds cross-service deny assertions for every service role (${stage})`, () => {
      const cases = buildServiceIamSimulations(stage, ACCOUNT_ID, REGION, roleArns);
      assert.ok(cases.length > 0);
      assert.ok(cases.every((c) => c.expect === "implicitDeny"));

      for (const service of SERVICE_NAMES) {
        const svcCases = cases.filter((c) => c.role === roleArns[service]);

        // Must deny dynamodb:GetItem on every other service's table
        for (const other of SERVICE_NAMES) {
          if (other === service) continue;
          const tableBase = SERVICE_PRIMARY_TABLES[other];
          if (!tableBase) continue;
          const expectedTable = `${stage === "live" ? "VF" : "VF-Dev"}-${tableBase}`;
          assert.ok(
            svcCases.some(
              (c) =>
                c.actions.includes("dynamodb:GetItem") &&
                c.resources.some((r) => r.endsWith(`:table/${expectedTable}`)),
            ),
            `${service} missing dynamodb:GetItem deny case for ${expectedTable}`,
          );
        }

        // Must deny lambda:InvokeFunction on every unlisted SERVICE_CALLS target
        for (const call of SERVICE_CALLS) {
          if (call.owner === service || call.callers.includes(service)) continue;
          const fnName = serviceFunctionName(stage, call.owner, call.fn);
          assert.ok(
            svcCases.some(
              (c) =>
                c.actions.includes("lambda:InvokeFunction") &&
                c.resources.some((r) => r.endsWith(`:function:${fnName}`)),
            ),
            `${service} missing lambda:InvokeFunction deny case for ${fnName}`,
          );
        }
      }

      // videos infrastructure role must also be denied render-request (state machine only)
      const renderRequestFn = serviceFunctionName(stage, "render", "request");
      assert.ok(
        cases.some(
          (c) =>
            c.role === roleArns.videos &&
            c.actions.includes("lambda:InvokeFunction") &&
            c.resources.some((r) => r.endsWith(`:function:${renderRequestFn}`)),
        ),
        `videos missing lambda:InvokeFunction deny case for ${renderRequestFn}`,
      );
    });
  }
});
