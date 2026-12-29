// Node built-in test runner, assertions and file helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Service map and the boundary builders under test
import { SERVICE_CALLS, SERVICE_NAMES, type ServiceName } from "@vf/shared";
import { buildDeployStatements, type IamPolicyStatement } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import { buildServiceBoundary } from "@vf/scripts/bootstrapCi/src/serviceBoundary.utils";
import { buildBootstrapTemplate, buildBoundariesTemplate } from "@vf/scripts/bootstrapCi/src/template.utils";

const ACCOUNT_ID = "123456789012";
const REGION = "eu-west-1";
const BUCKET_OWNERS: readonly ServiceName[] = ["pitches", "videos", "render"];

const toList = (value: string | string[] | undefined): string[] => (value === undefined ? [] : [value].flat());

function statementsOf(service: ServiceName): IamPolicyStatement[] {
  return buildServiceBoundary(ACCOUNT_ID, REGION, service).Statement;
}

// Every resource of the statements that allow an action of the given AWS service
function resourcesFor(service: ServiceName, actionPrefix: string): string[] {
  return statementsOf(service)
    .filter((s) => toList(s.Action).some((a) => a.startsWith(actionPrefix)))
    .flatMap((s) => toList(s.Resource));
}

const capitalize = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

describe("permissions boundary per service", () => {
  for (const service of SERVICE_NAMES) {
    describe(service, () => {
      it("reaches only its own tables", () => {
        const own = new RegExp(`^arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/VF(-Dev)?-${capitalize(service)}-\\*(/index/\\*)?$`);
        const resources = resourcesFor(service, "dynamodb:");
        for (const arn of resources) assert.match(arn, own);
        // core owns no table; the others need both stages, with indexes
        assert.equal(resources.length, service === "core" ? 0 : 4);
      });

      it("reaches only its own bucket", () => {
        const expected = ["dev", "live"].flatMap((stage) => {
          const bucket = `arn:aws:s3:::vf-${stage}-${service}-assets-${ACCOUNT_ID}`;
          return [bucket, `${bucket}/*`];
        });
        assert.deepEqual(resourcesFor(service, "s3:"), BUCKET_OWNERS.includes(service) ? expected : []);
      });

      it("invokes only its own functions and its SERVICE_CALLS targets", () => {
        const fn = (name: string) => `arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${name}`;
        const targets = SERVICE_CALLS.filter((call) => call.callers.includes(service)).flatMap((call) => [
          fn(`vf-dev-${call.owner}-${call.fn}`),
          fn(`vf-${call.owner}-${call.fn}`),
        ]);
        assert.deepEqual(
          resourcesFor(service, "lambda:").sort(),
          [fn(`vf-dev-${service}-*`), fn(`vf-${service}-*`), ...targets].sort(),
        );
        for (const s of statementsOf(service)) {
          for (const a of toList(s.Action).filter((x) => x.startsWith("lambda:"))) assert.equal(a, "lambda:InvokeFunction");
        }
      });

      it("uses only its own queues and parameters", () => {
        const queue = new RegExp(`:vf-(dev|live)-${service}(-\\*)?$`);
        for (const arn of resourcesFor(service, "sqs:")) assert.match(arn, queue);
        const parameters: Partial<Record<ServiceName, string>> = {
          core: "auth/allowed-emails",
          account: "account/|openrouter/api-key",
          ai: "ai/|defaults/",
          videos: "videos/|limits/video-max-usd",
          youtube: "youtube/|google/oauth-client-id",
        };
        const own = new RegExp(`:parameter/(vf/(dev|live)/(${parameters[service] ?? `${service}/`})|vf-secrets/(dev|live)/users/)`);
        const resources = resourcesFor(service, "ssm:");
        assert.ok(resources.length > 0);
        for (const arn of resources) assert.match(arn, own);
      });

      it("publishes events only under its own source", () => {
        const puts = statementsOf(service).filter((s) => toList(s.Action).includes("events:PutEvents"));
        assert.equal(puts.length, service === "core" ? 0 : 1);
        for (const s of puts) {
          assert.deepEqual(s.Action, ["events:PutEvents"]);
          assert.deepEqual(s.Condition, { StringEquals: { "events:source": `vf.${service}` } });
          assert.deepEqual(s.Resource, ["dev", "live"].map((stage) => `arn:aws:events:${REGION}:${ACCOUNT_ID}:event-bus/vf-${stage}-events`));
        }
      });

      it("holds user secrets, fleet and workflow rights only where they belong", () => {
        const text = JSON.stringify(statementsOf(service));
        assert.equal(text.includes("vf-secrets"), service === "account");
        for (const action of ["ec2:", "iam:PassRole", "states:SendTask"]) assert.equal(text.includes(action), service === "render", action);
        assert.equal(text.includes("states:StartExecution"), service === "videos");
        assert.equal(text.includes("ssm:PutParameter"), service === "account");
      });

      it("has no service wildcard action and fits an IAM managed policy", () => {
        const statements = statementsOf(service);
        for (const s of statements) {
          for (const action of toList(s.Action)) assert.equal(action.includes("*"), false, action);
          // Only calls that AWS cannot scope, or that each role scopes itself, use every resource
          if (toList(s.Resource).includes("*")) {
            for (const action of toList(s.Action)) assert.match(action, /^(ec2:|states:SendTask|logs:)/);
          }
        }
        const size = JSON.stringify(buildServiceBoundary(ACCOUNT_ID, REGION, service)).length;
        assert.ok(size <= 6144, `${service} boundary is ${size} characters`);
      });
    });
  }

  it("only videos may publish to a topic, and only to core's alerts topics", () => {
    for (const service of SERVICE_NAMES) {
      const sns = statementsOf(service).filter((s) => toList(s.Action).some((action) => action.startsWith("sns:")));
      if (service !== "videos") {
        assert.deepEqual(sns, [], service);
        continue;
      }
      assert.equal(sns.length, 1);
      assert.deepEqual(sns[0]?.Action, ["sns:Publish"]);
      assert.deepEqual(sns[0]?.Resource, [
        `arn:aws:sns:${REGION}:${ACCOUNT_ID}:vf-dev-alerts`,
        `arn:aws:sns:${REGION}:${ACCOUNT_ID}:vf-live-alerts`,
      ]);
    }
  });

  it("render may pass only its worker role, and only to EC2", () => {
    const pass = statementsOf("render").find((s) => toList(s.Action).includes("iam:PassRole"));
    assert.deepEqual(pass?.Action, ["iam:PassRole"]);
    assert.deepEqual(pass?.Resource, ["dev", "live"].map((stage) => `arn:aws:iam::${ACCOUNT_ID}:role/vf-${stage}-render-worker-role`));
    assert.deepEqual(pass?.Condition, { StringEquals: { "iam:PassedToService": "ec2.amazonaws.com" } });
  });

  it("the bootstrap stacks create each boundary, and deploy roles may attach only these and the old one", () => {
    const template = buildBootstrapTemplate({ repo: "owner/repo", accountId: ACCOUNT_ID, createOidcProvider: false });
    const names = Object.values({ ...template.Resources, ...buildBoundariesTemplate(ACCOUNT_ID).Resources })
      .map((r) => r.Properties as { ManagedPolicyName?: string; PolicyDocument?: object })
      .filter((p) => /boundary/.test(p.ManagedPolicyName ?? ""));
    const expected = ["vf-ci-permissions-boundary", ...SERVICE_NAMES.map((s) => `vf-boundary-${s}`)];
    assert.deepEqual(names.map((p) => p.ManagedPolicyName), expected);
    for (const service of SERVICE_NAMES) {
      const created = names.find((p) => p.ManagedPolicyName === `vf-boundary-${service}`);
      assert.deepEqual(created?.PolicyDocument, buildServiceBoundary(ACCOUNT_ID, REGION, service));
    }
    for (const stage of ["dev", "live"] as const) {
      const attach = buildDeployStatements(ACCOUNT_ID, REGION, stage).filter(
        (s) => s.Effect === "Allow" && toList(s.Action).includes("iam:PutRolePermissionsBoundary"),
      );
      assert.equal(attach.length, 1);
      assert.deepEqual(
        attach[0]?.Condition?.StringEquals?.["iam:PermissionsBoundary"],
        expected.map((name) => `arn:aws:iam::${ACCOUNT_ID}:policy/${name}`),
      );
    }
  });

  it("the pipeline deploys the services in the order of the service list", () => {
    const src = readFileSync(join(process.cwd(), "packages/testing/pipeline/deploy-stage.js"), "utf8");
    assert.ok(src.includes(`SERVICE_ORDER = [${SERVICE_NAMES.map((s) => `"${s}"`).join(", ")}];`));
  });
});
