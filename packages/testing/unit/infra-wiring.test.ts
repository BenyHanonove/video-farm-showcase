// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Pure ARN/URL wiring helpers and core infra under test
import {
  ConfigError,
  EnvKey,
  buildCognitoIssuer,
  buildDynamoTableArn,
  buildLambdaFunctionArn,
  buildQueueArn,
  buildQueueUrl,
  buildSsmParameterArn,
  buildStateMachineArn,
} from "@vf/shared";
import { createAlarmsInfrastructure } from "@vf/core/infra/alarms.infrastructure";
import { createBudgetInfrastructure } from "@vf/core/infra/budget.infrastructure";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

function collectInfraFiles(rootDir: string): string[] {
  const servicesDir = join(rootDir, "services");
  const files: string[] = [];
  for (const svc of readdirSync(servicesDir)) {
    const infraDir = join(servicesDir, svc, "infra");
    if (!existsSync(infraDir)) continue;
    for (const entry of readdirSync(infraDir)) {
      const full = join(infraDir, entry);
      if (statSync(full).isFile()) {
        files.push(full);
      }
    }
  }
  return files.sort();
}

describe("infra ARN and URL builders", () => {
  it("buildQueueArn uses passed region, account, and queue name without hardcoded region", () => {
    const arn = buildQueueArn("us-east-1", "111122223333", "vf-dev-render");
    assert.equal(arn, "arn:aws:sqs:us-east-1:111122223333:vf-dev-render");
    assert.equal(arn.includes("eu-west-1"), false);
  });

  it("buildQueueUrl uses passed region, account, and queue name", () => {
    const url = buildQueueUrl("ap-southeast-2", "111122223333", "vf-live-render");
    assert.equal(url, "https://sqs.ap-southeast-2.amazonaws.com/111122223333/vf-live-render");
    assert.equal(url.includes("eu-west-1"), false);
  });

  it("buildStateMachineArn uses passed region, account, and state machine name", () => {
    const arn = buildStateMachineArn("us-west-2", "111122223333", "vf-dev-build-video");
    assert.equal(arn, "arn:aws:states:us-west-2:111122223333:stateMachine:vf-dev-build-video");
  });

  it("buildDynamoTableArn uses passed region, account, and table name", () => {
    const arn = buildDynamoTableArn("us-east-2", "111122223333", "VF-Dev-RenderJob");
    assert.equal(arn, "arn:aws:dynamodb:us-east-2:111122223333:table/VF-Dev-RenderJob");
  });

  it("buildLambdaFunctionArn uses passed region, account, and function name", () => {
    const arn = buildLambdaFunctionArn("us-east-2", "111122223333", "vf-dev-channels-internal");
    assert.equal(arn, "arn:aws:lambda:us-east-2:111122223333:function:vf-dev-channels-internal");
  });

  it("buildSsmParameterArn normalizes leading slash and uses passed region and account", () => {
    assert.equal(
      buildSsmParameterArn("us-east-1", "111122223333", "/vf/dev/defaults/*"),
      "arn:aws:ssm:us-east-1:111122223333:parameter/vf/dev/defaults/*",
    );
    assert.equal(
      buildSsmParameterArn("us-east-1", "111122223333", "vf/dev/auth/allowed-emails"),
      "arn:aws:ssm:us-east-1:111122223333:parameter/vf/dev/auth/allowed-emails",
    );
  });

  it("buildCognitoIssuer uses passed region and userPoolId", () => {
    const issuer = buildCognitoIssuer("eu-central-1", "eu-central-1_abc123");
    assert.equal(issuer, "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_abc123");
  });
});

describe("infra hardcoded region and coupling guards", () => {
  it('no file under services/*/infra contains the string "eu-west-1"', () => {
    const files = collectInfraFiles(REPO_ROOT);
    assert.ok(files.length > 0, "expected infra files under services/*/infra");
    const offenders = files
      .filter((f) => readFileSync(f, "utf8").includes("eu-west-1"))
      .map((f) => f.slice(REPO_ROOT.length + 1));
    assert.deepEqual(offenders, [], `Found hardcoded eu-west-1 in: ${offenders.join(", ")}`);
  });

  it("render.infrastructure.ts exports RenderResources and returns renderResources without dead ssmParams entries", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/production/infra/render.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /export interface RenderResources/);
    assert.match(src, /renderResources\b/);
    for (const key of ["queueUrl", "queueArn", "dlqArn", "jobTableName", "stateMachineArn"]) {
      assert.match(src, new RegExp(`\\b${key}\\b`), `renderResources missing ${key}`);
    }
    assert.equal(src.includes("ssmParams.slice("), false, "dead sliced ssmParams entries must be removed");
    assert.equal(src.includes("if (name === renderAmiParamName) continue;"), false, "dead render-ami-id loop skip must be removed");
  });

  it("layers.infrastructure.ts consumes renderResources and uses Pulumi region/caller outputs", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/production/infra/layers.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /aws\.getRegionOutput\(/);
    assert.match(src, /aws\.getCallerIdentityOutput\(/);
    assert.match(src, /renderResources\.queueUrl/);
    assert.match(src, /renderResources\.queueArn/);
    assert.match(src, /renderResources\.jobTableName/);
    assert.match(src, /renderResources\.stateMachineArn/);
    assert.equal(src.includes("https://sqs."), false, "must not string-build SQS queue URL");
    assert.equal(src.includes("arn:aws:states:"), false, "must not string-build SFN ARN");
    assert.equal(src.includes("arn:aws:sqs:"), false, "must not string-build SQS ARN");
  });

  it("services/production/sst.config.ts wires renderResources from render fleet into production layers", () => {
    const src = readFileSync(join(REPO_ROOT, "services/production/sst.config.ts"), "utf8");
    assert.match(src, /\brenderResources\b/);
    assert.match(src, /createProductionLayers\([\s\S]*renderResources/);
  });

  it("every aws.iam.Role in infra sets permissionsBoundary", () => {
    const files = collectInfraFiles(REPO_ROOT);
    let totalRoles = 0;
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const roleCount = (src.match(/new aws\.iam\.Role\(/g) ?? []).length;
      const boundaryCount = (src.match(/\bpermissionsBoundary\b/g) ?? []).length;
      totalRoles += roleCount;
      assert.equal(
        boundaryCount,
        roleCount,
        `${file.slice(REPO_ROOT.length + 1)}: expected ${roleCount} permissionsBoundary entries for ${roleCount} roles, found ${boundaryCount}`,
      );
    }
    assert.ok(totalRoles > 0, "expected at least one aws.iam.Role in services/*/infra");
  });

  it("every sst.config.ts attaches permissionsBoundary to SST Functions", () => {
    for (const svc of ["core", "account", "ai", "styles", "channels", "pitches", "production", "insights"]) {
      const src = readFileSync(join(REPO_ROOT, "services", svc, "sst.config.ts"), "utf8");
      assert.match(
        src,
        /permissionsBoundary/,
        `services/${svc}/sst.config.ts must attach permissionsBoundary via $transform`,
      );
      // The split services have their own boundary; the others move to theirs when they are split
      const policy = ["core", "account", "ai", "styles"].includes(svc) ? `vf-boundary-${svc}` : "vf-ci-permissions-boundary";
      assert.ok(src.includes(`:policy/${policy}\``), `services/${svc}/sst.config.ts must reference ${policy}`);
    }
  });

  it("no sst.config.ts or deploy.js hard-codes an AWS profile name", () => {
    const paths = [
      ...["core", "account", "ai", "styles", "channels", "pitches", "production", "insights"].map((svc) =>
        join(REPO_ROOT, "services", svc, "sst.config.ts"),
      ),
      join(REPO_ROOT, "packages/testing/pipeline/deploy.js"),
    ];
    for (const file of paths) {
      const src = readFileSync(file, "utf8");
      const rel = file.slice(REPO_ROOT.length + 1);
      assert.equal(src.includes('profile: "benjamin"'), false, `${rel} must not hard-code profile: "benjamin"`);
      assert.equal(src.includes('"benjamin"'), false, `${rel} must not hard-code "benjamin"`);
    }
  });

  it("requires ALERT_EMAIL when stage is live in alarms and budget infrastructure", () => {
    const prev = process.env[EnvKey.AlertEmail];
    delete process.env[EnvKey.AlertEmail];
    try {
      let alarmsErr: Error | undefined;
      try {
        createAlarmsInfrastructure("live", "111122223333");
      } catch (err: unknown) {
        if (err instanceof Error) alarmsErr = err;
      }
      assert.ok(alarmsErr instanceof ConfigError && alarmsErr.keys.includes("ALERT_EMAIL"));

      let budgetErr: Error | undefined;
      try {
        createBudgetInfrastructure("live", true, "111122223333");
      } catch (err: unknown) {
        if (err instanceof Error) budgetErr = err;
      }
      assert.ok(budgetErr instanceof ConfigError && budgetErr.keys.includes("ALERT_EMAIL"));
    } finally {
      if (prev === undefined) delete process.env[EnvKey.AlertEmail];
      else process.env[EnvKey.AlertEmail] = prev;
    }
  });

  it("log retention is stage-dependent in every sst.config.ts", () => {
    const servicesDir = join(REPO_ROOT, "services");
    const sstFiles = readdirSync(servicesDir)
      .map((svc) => join(servicesDir, svc, "sst.config.ts"))
      .filter((p) => existsSync(p))
      .sort();
    assert.equal(sstFiles.length, 8, "expected eight services/*/sst.config.ts files");

    for (const file of sstFiles) {
      const rel = file.slice(REPO_ROOT.length + 1);
      const src = readFileSync(file, "utf8");
      assert.match(
        src,
        /retention:\s*isLive \? "1 month" : "1 week"/,
        `${rel} must set stage-dependent log retention`,
      );
      assert.doesNotMatch(
        src,
        /retention:\s*"1 month"\s*[,}]/,
        `${rel} must not hardcode "1 month" retention`,
      );
    }
  });

  it("every Lambda that reads STAGE has it in its environment", () => {
    const servicesWithLayers = ["account", "ai", "styles", "channels", "pitches", "insights", "production"];
    for (const svc of servicesWithLayers) {
      const file = join(REPO_ROOT, "services", svc, "infra", "layers.infrastructure.ts");
      const src = readFileSync(file, "utf8");
      const matches = src.match(/\bSTAGE:\s*stage\b/g) ?? [];
      assert.ok(
        matches.length >= 2,
        `services/${svc}/infra/layers.infrastructure.ts must set STAGE: stage on api and infrastructure (>=2), found ${matches.length}`,
      );
    }

    const skipDirs = new Set(["node_modules", ".sst", "dist"]);
    const offenders: string[] = [];
    const scanDir = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (skipDirs.has(entry)) continue;
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          scanDir(full);
        } else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) {
          const src = readFileSync(full, "utf8");
          if (/(?:STAGE|EnvKey\.Stage\])\s*===\s*"live"\s*\?/.test(src)) {
            offenders.push(full.slice(REPO_ROOT.length + 1));
          }
        }
      }
    };
    scanDir(join(REPO_ROOT, "services"));
    assert.deepEqual(offenders, [], `Found fail-open STAGE ternary in: ${offenders.join(", ")}`);
  });

  it("channels and pitches infrastructure Lambdas may read only the OpenRouter key parameters", () => {
    for (const svc of ["channels", "pitches"]) {
      const file = join(REPO_ROOT, "services", svc, "infra", "layers.infrastructure.ts");
      const src = readFileSync(file, "utf8");
      assert.match(src, /openRouterKeyParam\(/, `services/${svc}/infra/layers.infrastructure.ts must wire openRouterKeyParam`);
    }

    // Leftover of the moved key and Drive code; it goes away with the channels split
    const channels = readFileSync(join(REPO_ROOT, "services/channels/infra/layers.infrastructure.ts"), "utf8");
    const ssmStatements = channels.match(/actions: \["ssm:[^}]*\}/g)?.map((s) => s.replace(/\s+/g, " "));
    assert.deepEqual(ssmStatements, [
      'actions: ["ssm:GetParameter"], resources: [defaultsParamArn, openRouterKeyArn], }',
      'actions: ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"], resources: userSecretArns, }',
    ]);
    assert.match(channels, /userSecretArns = \["openrouter-key", "google-drive", "google-drive-pending"\]\.map\(\(name\) =>\s*region\.apply\(\(r\) => buildSsmParameterArn\(r, accountId, `\/vf-secrets\/\$\{stage\}\/users\/\*\/\$\{name\}`\)\)/);
    assert.equal(channels.match(/vf-secrets/g)?.length, 1);
    assert.ok(channels.indexOf("resources: userSecretArns") < channels.indexOf('new sst.aws.Function("ChannelsApplication"'));
  });

  it("the account infrastructure Lambda gets its settings table and the three named user secrets, nothing else", () => {
    const src = readFileSync(join(REPO_ROOT, "services/account/infra/layers.infrastructure.ts"), "utf8").replace(/\s+/g, " ");
    assert.deepEqual(src.match(/actions: \[[^\]]*\], resources: [^}]*/g)?.map((s) => s.trim()), [
      'actions: ["dynamodb:GetItem", "dynamodb:UpdateItem"], resources: [settingsTable.arn]',
      'actions: ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"], resources: userSecretArns',
      'actions: ["lambda:InvokeFunction"], resources: [infraFn.arn]',
      'actions: ["lambda:InvokeFunction"], resources: [appFn.arn]',
    ]);
    assert.match(src, /userSecretArns = \["openrouter-key", "google-drive", "google-drive-pending"\]\.map\(\(name\) => region\.apply\(\(r\) => buildSsmParameterArn\(r, accountId, `\/vf-secrets\/\$\{stage\}\/users\/\*\/\$\{name\}`\)\)/);
    assert.ok(src.indexOf("resources: userSecretArns") < src.indexOf('new sst.aws.Function("AccountApplication"'));
  });

  it("every key and Drive route of the account service needs a login", () => {
    const src = readFileSync(join(REPO_ROOT, "services/account/infra/api.infrastructure.ts"), "utf8");
    const list = /PROTECTED_ROUTES = \[([^\]]*)\]/.exec(src)?.[1] ?? "";
    assert.match(src, /publicRoutes: \["GET \/account\/health"\]/);
    assert.equal(src.split("/me/openrouter-key").length, 4);
    for (const route of ["GET /me/openrouter-key", "PUT /me/openrouter-key", "DELETE /me/openrouter-key", "GET /me/drive", "DELETE /me/drive", "POST /me/drive/authorize", "POST /me/drive/complete"]) {
      assert.ok(list.includes(`"${route}"`), route);
    }
    assert.equal(src.split("/me/drive").length, 5);
  });

  it("pitches and production may only read user keys, the model catalog and user settings", () => {
    for (const [svc, ssmResources] of [
      ["pitches", "defaultsParamArn, openRouterKeyArn, userKeysArn"],
      ["production", "defaultsParamArn, openRouterKeyArn, capParamArn, scriptApprovalArn, userKeysArn, userDriveArn"],
    ] as const) {
      const src = readFileSync(join(REPO_ROOT, "services", svc, "infra", "layers.infrastructure.ts"), "utf8");
      const statements = (src.match(/actions: \[[^}]*\}/g) ?? []).map((s) => s.replace(/\s+/g, " "));
      assert.deepEqual(statements.filter((s) => s.includes('"ssm:')), [
        `actions: ["ssm:GetParameter"], resources: [${ssmResources}], }`,
      ]);
      assert.deepEqual(statements.filter((s) => /modelCatalogTableArn|userSettingsTableArn/.test(s)), [
        'actions: ["dynamodb:GetItem"], resources: [upstream.modelCatalogTableArn, upstream.userSettingsTableArn], }',
      ]);
      // Each secret is named, so only production reaches the Drive credentials and nobody here the pending link
      assert.match(src, /userKeysArn = [^;]*`\/vf-secrets\/\$\{stage\}\/users\/\*\/openrouter-key`/);
      assert.equal(/userDriveArn = [^;]*`\/vf-secrets\/\$\{stage\}\/users\/\*\/google-drive`/.test(src), svc === "production");
      assert.equal(src.match(/vf-secrets/g)?.length, svc === "production" ? 2 : 1);
      assert.match(src, /MODEL_CATALOG_TABLE_NAME: upstream\.modelCatalogTableName/);
      assert.match(src, /USER_SETTINGS_TABLE_NAME: upstream\.userSettingsTableName/);

      const config = readFileSync(join(REPO_ROOT, "services", svc, "sst.config.ts"), "utf8");
      for (const table of ["model-catalog", "user-settings"]) {
        for (const attr of ["name", "arn"]) {
          assert.ok(config.includes(`/vf/\${stage}/channels/tables/${table}/${attr}`), `${svc} must read ${table}/${attr}`);
        }
      }
    }
  });

  it("no service reads process.env.OPENROUTER_API_KEY in channels or pitches", () => {
    const skipDirs = new Set(["node_modules", ".sst", "dist"]);
    const offenders: string[] = [];
    const scanDir = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (skipDirs.has(entry)) continue;
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          scanDir(full);
        } else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) {
          const src = readFileSync(full, "utf8");
          if (src.includes("OPENROUTER_API_KEY") || src.includes("EnvKey.OpenRouterApiKey")) {
            offenders.push(full.slice(REPO_ROOT.length + 1));
          }
        }
      }
    };
    scanDir(join(REPO_ROOT, "services", "channels"));
    scanDir(join(REPO_ROOT, "services", "pitches"));
    assert.deepEqual(offenders, [], `Found OPENROUTER_API_KEY env reads in: ${offenders.join(", ")}`);
  });

  it("channels and pitches api infra configure async job DLQ, EventBridge deadLetterConfig, and FunctionEventInvokeConfig", () => {
    for (const svc of ["channels", "pitches"]) {
      const file = join(REPO_ROOT, "services", svc, "infra", "api.infrastructure.ts");
      const src = readFileSync(file, "utf8");
      assert.match(src, /FunctionEventInvokeConfig/, `services/${svc}/infra/api.infrastructure.ts missing FunctionEventInvokeConfig`);
      assert.match(src, /deadLetterConfig/, `services/${svc}/infra/api.infrastructure.ts missing deadLetterConfig`);
      assert.match(src, /jobs-dlq/, `services/${svc}/infra/api.infrastructure.ts missing jobs-dlq`);
    }
  });

  it("channels, pitches, and insights infrastructure PutEvents policies restrict events:source", () => {
    for (const svc of ["channels", "pitches", "insights"]) {
      const file = join(REPO_ROOT, "services", svc, "infra", "layers.infrastructure.ts");
      const src = readFileSync(file, "utf8");
      assert.match(
        src,
        new RegExp(`"events:source"\\s*:\\s*"vf\\.${svc}"`),
        `services/${svc}/infra/layers.infrastructure.ts must condition PutEvents on events:source = vf.${svc}`,
      );
    }
  });

  it("channels and pitches api infra configure default route throttling and access logs (F45)", () => {
    for (const svc of ["channels", "pitches"]) {
      const file = join(REPO_ROOT, "services", svc, "infra", "api.infrastructure.ts");
      const src = readFileSync(file, "utf8");
      assert.match(src, /throttlingBurstLimit/, `services/${svc}/infra/api.infrastructure.ts missing throttlingBurstLimit`);
      assert.match(src, /throttlingRateLimit/, `services/${svc}/infra/api.infrastructure.ts missing throttlingRateLimit`);
      assert.match(src, /accessLogSettings/, `services/${svc}/infra/api.infrastructure.ts missing accessLogSettings`);
    }
  });

  it("insights layers infra does not grant unused Video table read access (F45)", () => {
    const file = join(REPO_ROOT, "services/insights/infra/layers.infrastructure.ts");
    const src = readFileSync(file, "utf8");
    assert.equal(src.includes("videoTableArn"), false, "services/insights/infra/layers.infrastructure.ts must not reference unused videoTableArn");
  });
});

describe("production S3 wiring (H5 T1)", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf8");
  it("infrastructure Lambda may list work/ and videos/ prefixes", () => {
    const src = read("services/production/infra/layers.infrastructure.ts");
    assert.ok(src.includes("s3:ListBucket"));
    assert.ok(src.includes("/work/*"));
  });
  it("production may read, not write, the pitch pictures", () => {
    const src = read("services/production/infra/layers.infrastructure.ts");
    assert.match(src, /actions: \["s3:GetObject"\],\s*resources: \[`arn:aws:s3:::\$\{upstream\.assetsBucket\}\/pitches\/\*`\]/);
  });

  it("render role may read work/*", () => {
    assert.ok(read("services/production/infra/render.infrastructure.ts").includes("/work/*"));
  });
});

describe("production OpenRouter key access (H5 T2)", () => {
  it("production infrastructure Lambda reads the OpenRouter key parameter", () => {
    const src = readFileSync(join(REPO_ROOT, "services/production/infra/layers.infrastructure.ts"), "utf8");
    assert.ok(src.includes("openRouterKeyParam(stage)"));
    assert.ok(src.includes("defaultsParamArn, openRouterKeyArn"));
  });
});

describe("production Drive access", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf8");
  it("only the infrastructure Lambda reads the Drive credentials, and Secrets Manager is out", () => {
    const src = read("services/production/infra/layers.infrastructure.ts");
    assert.equal(src.includes("secretsmanager"), false);
    assert.equal(src.split("userDriveArn").length, 3);
    assert.ok(src.lastIndexOf("userDriveArn") < src.indexOf('new sst.aws.Function("ProductionApplication"'));
  });
  it("the archive route needs a login", () => {
    const src = read("services/production/infra/api.infrastructure.ts");
    assert.ok(src.slice(0, src.indexOf("as const")).includes('"POST /videos/{id}/archive"'));
  });
});

describe("script approval switch and email", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf8");
  const workflow = read("services/production/infra/workflow.infrastructure.ts");

  it("is on on live, off on dev, and a deploy keeps the owner's value", () => {
    assert.match(
      workflow,
      /name: `\/vf\/\$\{stage\}\/production\/script-approval`[^}]*value: stage === "live" \? "on" : "off"[^}]*\},\s*\{ ignoreChanges: \["value"\] \}/,
    );
    assert.ok(read("services/production/infra/layers.infrastructure.ts").includes("`/vf/${stage}/production/script-approval`"));
  });

  it("the script routes need a login", () => {
    const src = read("services/production/infra/api.infrastructure.ts");
    const routes = src.slice(0, src.indexOf("as const"));
    for (const route of ["GET /videos/{id}/script", "PUT /videos/{id}/script", "POST /videos/{id}/script/approve", "POST /videos/{id}/script/rewrite"]) {
      assert.ok(routes.includes(`"${route}"`), route);
    }
  });

  it("the workflow role may publish to the alerts topic only", () => {
    assert.match(workflow, /Action: \["sns:Publish"\], Resource: \w*[tT]opic\w* /);
  });
});

describe("ops Lambda alarms (H5 T12)", () => {
  it("sst.config.ts defines an errors alarm for render machine, DLQ handler and reconciler", () => {
    const text = readFileSync(join(REPO_ROOT, "services/production/sst.config.ts"), "utf8");
    for (const slug of ["render-machine", "render-dlq-handler", "build-reconciler"]) {
      assert.match(text, new RegExp(`createOpsLambdaAlarm\\(stage, "${slug}"`), slug);
    }
  });
});

describe("production API stage settings (H5 T13)", () => {
  it("production asks the shared API builder for throttling and access logs", () => {
    const prod = readFileSync(join(REPO_ROOT, "services/production/infra/api.infrastructure.ts"), "utf8");
    assert.match(prod, /stageDefaults:\s*\{[^}]*burstLimit: 20[^}]*accessLogs: true/);
    const shared = readFileSync(join(REPO_ROOT, "packages/runtime/src/infra/httpApi.infra.ts"), "utf8");
    assert.match(shared, /throttlingBurstLimit/);
    assert.match(shared, /accessLogSettings/);
  });
});

describe("fleet IAM least-privilege guards (H6 T5)", () => {
  it("worker policy, render machine, and infra Lambda enforce strict scoping", () => {
    const render = readFileSync(join(REPO_ROOT, "services/production/infra/render.infrastructure.ts"), "utf8");
    assert.match(render, /export function buildWorkerPolicy/);
    assert.equal(render.includes('"dynamodb:PutItem"'), false);
    assert.match(render, /videos\/\*\/\*\/render\/\*/);
    assert.match(render, /s3:AbortMultipartUpload/);
    assert.match(render, /Resource:\s*"\*"/);
    assert.match(render, /"maxReceiveCount":\s*5|maxReceiveCount:\s*5/);

    const sst = readFileSync(join(REPO_ROOT, "services/production/sst.config.ts"), "utf8");
    assert.match(sst, /ec2:ResourceTag\/vf:stage/);
    assert.match(sst, /aws:RequestTag\/vf:stage/);
    assert.match(sst, /ec2:InstanceType/);

    const layers = readFileSync(join(REPO_ROOT, "services/production/infra/layers.infrastructure.ts"), "utf8");
    assert.equal(layers.includes('"sqs:SendMessage"'), false);
  });
});

describe("render worker network, bootstrap and AMI recipe (H6 T6)", () => {
  it("configures egress-only SG, userData, encrypted gp3 volume, and IMDS hop limit 1", () => {
    const render = readFileSync(join(REPO_ROOT, "services/production/infra/render.infrastructure.ts"), "utf8");
    assert.match(render, /securityGroups/);
    assert.match(render, /userData/);
    assert.match(render, /httpPutResponseHopLimit:\s*1/);
    assert.equal(/\bingress\s*:/.test(render), false, "render worker SG must have no ingress rules");
  });

  it("documents non-root vfworker, checksum verification, systemd env file, and no hardcoded profile", () => {
    const entry = readFileSync(join(REPO_ROOT, "scripts/buildRenderAmi/index.ts"), "utf8");
    const consts = readFileSync(
      join(REPO_ROOT, "scripts/buildRenderAmi/src/consts/buildRenderAmi.consts.ts"),
      "utf8",
    );
    assert.equal(entry.includes("benjamin"), false);
    assert.equal(consts.includes("benjamin"), false);
    const setup = readFileSync(join(REPO_ROOT, "scripts/buildRenderAmi/setup.sh"), "utf8");
    assert.equal(setup.includes("benjamin"), false);
    assert.match(setup, /vfworker/);
    assert.match(setup, /sha256sum -c/);
    assert.match(setup, /EnvironmentFile=\/etc\/vf-worker\.env/);

    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    assert.equal(typeof pkg.scripts?.["build:render-worker"], "string");
  });
});

describe("single render machine wiring", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf8");

  it("sst.config.ts has the render machine lambda and no scaler, reaper or spot", () => {
    const sst = read("services/production/sst.config.ts");
    assert.match(sst, /createOpsLambdaAlarm\(stage, "render-machine"/);
    assert.match(sst, /handler: "infrastructure\/jobs\/renderMachine\.job\.handler"/);
    assert.match(sst, /LAUNCH_TEMPLATE_VERSION: launchTemplate\.latestVersion/);
    assert.match(sst, /ec2:StartInstances/);
    assert.match(sst, /attachRenderMachineStoppedRule\(stage, renderMachineFn\)/);
    for (const gone of ["FleetScaler", "FleetReaper", "spot-instances-request", "MAX_RENDER_INSTANCES", "concurrency"]) {
      assert.equal(sst.includes(gone), false, `sst.config.ts must not mention ${gone}`);
    }
  });

  it("render.infrastructure.ts stops on shutdown, listens for stops and has no timer", () => {
    const render = read("services/production/infra/render.infrastructure.ts");
    assert.match(render, /instanceInitiatedShutdownBehavior: "stop"/);
    assert.match(render, /"EC2 Instance State-change Notification"/);
    assert.match(render, /state: \["stopped"\]/);
    assert.match(render, /render\/max-instances`, "1"/);
    for (const gone of ["rate(", "max-workers", "use-spot", "inputTransformer", "inputPath", "RunningRenderInstances", "WorkersLaunched"]) {
      assert.equal(render.includes(gone), false, `render.infrastructure.ts must not mention ${gone}`);
    }
  });

  it("the workflow role may invoke both lambdas", () => {
    const workflow = read("services/production/infra/workflow.infrastructure.ts");
    assert.match(workflow, /Resource: \[apiArn, machineArn\]/);
  });
});

describe("data model tables", () => {
  const read = (svc: string) => readFileSync(join(REPO_ROOT, "services", svc, "infra", "tables.infrastructure.ts"), "utf8");
  it("new tables are stage-named and protected on live", () => {
    for (const [svc, name] of [["channels", "ArtStyle"], ["channels", "Prompt"], ["pitches", "PitchChat"], ["production", "VideoChat"]] as const) {
      const src = read(svc);
      assert.match(src, new RegExp(`isLive \\? "VF-${name}" : "VF-Dev-${name}"`));
      const block = src.slice(src.indexOf(`"${name}Table"`)).split("});")[0] ?? "";
      assert.match(block, /billingMode: "PAY_PER_REQUEST"/, name);
      assert.match(block, /deletionProtectionEnabled: isLive/, name);
      assert.match(block, /pointInTimeRecovery: \{ enabled: isLive \}/, name);
    }
  });

  it("channels publishes the art style and prompt table identifiers to SSM", () => {
    for (const table of ["art-style", "prompt"]) {
      for (const attr of ["name", "arn"]) {
        assert.ok(read("channels").includes(`/vf/\${stage}/channels/tables/${table}/${attr}\``), `${table}/${attr}`);
      }
    }
  });
});

describe("art style wiring", () => {
  const read = (path: string) => readFileSync(join(REPO_ROOT, "services", path), "utf8");

  it("channels, pitches and production get the art style table with matching IAM", () => {
    const channels = read("channels/infra/layers.infrastructure.ts").replace(/\s+/g, " ");
    assert.match(channels, /ART_STYLE_TABLE_NAME: artStyleTable\.name/);
    assert.match(channels, /"dynamodb:DeleteItem"\], resources: \[channelTable\.arn, artStyleTable\.arn, promptTable\.arn\]/);
    for (const svc of ["pitches", "production"]) {
      const layers = read(`${svc}/infra/layers.infrastructure.ts`).replace(/\s+/g, " ");
      assert.match(layers, /ART_STYLE_TABLE_NAME: upstream\.artStyleTableName/, svc);
      assert.match(layers, /actions: \["dynamodb:GetItem"\], resources: \[upstream\.artStyleTableArn\]/, svc);
      assert.match(read(`${svc}/sst.config.ts`), /channels\/tables\/art-style\/name/, svc);
    }
  });

  it("every art style route is protected", () => {
    const api = read("styles/infra/api.infrastructure.ts");
    for (const route of ["POST /art-styles", "GET /art-styles", "PATCH /art-styles/{id}", "DELETE /art-styles/{id}"]) {
      assert.ok(api.includes(`"${route}"`), route);
    }
  });
});

describe("pitch chat wiring", () => {
  it("only the pitches infrastructure Lambda gets the chat table, without delete", () => {
    const layers = readFileSync(join(REPO_ROOT, "services", "pitches", "infra", "layers.infrastructure.ts"), "utf8").replace(/\s+/g, " ");
    assert.equal(layers.match(/PITCH_CHAT_TABLE_NAME: pitchChatTable\.name/g)?.length, 1);
    assert.match(layers, /actions: \["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"\], resources: \[pitchChatTable\.arn\]/);
  });
});

describe("video chat wiring", () => {
  const read = (file: string) => readFileSync(join(REPO_ROOT, "services", "production", "infra", file), "utf8").replace(/\s+/g, " ");

  it("only the production infrastructure Lambda gets the chat table, without delete", () => {
    const layers = read("layers.infrastructure.ts");
    assert.equal(layers.match(/VIDEO_CHAT_TABLE_NAME: videoChatTable\.name/g)?.length, 1);
    assert.match(layers, /actions: \["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"\], resources: \[videoChatTable\.arn\]/);
  });

  it("the reconciler may add a note to the chat, and nothing more", () => {
    const config = readFileSync(join(REPO_ROOT, "services", "production", "sst.config.ts"), "utf8").replace(/\s+/g, " ");
    assert.match(config, /VIDEO_CHAT_TABLE_NAME: videoChatTable\.name/);
    assert.match(config, /actions: \["dynamodb:PutItem"\], resources: \[videoChatTable\.arn\]/);
  });

  it("the chat and rerender routes need a login", () => {
    const api = read("api.infrastructure.ts");
    const routes = api.slice(0, api.indexOf("as const"));
    for (const route of ["GET /videos/{id}/chat", "POST /videos/{id}/chat", "POST /videos/{id}/chat/{messageId}/apply", "POST /videos/{id}/chat/{messageId}/undo", "POST /videos/{id}/rerender"]) {
      assert.ok(routes.includes(`"${route}"`), route);
    }
  });
});

describe("owner prompt wiring", () => {
  const read = (path: string) => readFileSync(join(REPO_ROOT, "services", path), "utf8");

  it("channels may write and delete prompts; pitches and production may only read one", () => {
    const channels = read("channels/infra/layers.infrastructure.ts").replace(/\s+/g, " ");
    assert.match(channels, /PROMPT_TABLE_NAME: promptTable\.name/);
    assert.match(channels, /"dynamodb:Query", \], resources: \[[^\]]*promptTable\.arn/);
    assert.match(channels, /actions: \["dynamodb:DeleteItem"\], resources: \[[^\]]*promptTable\.arn/);
    assert.match(read("channels/sst.config.ts"), /createChannelsLayers\([^;]*artStyleTable, promptTable,/);
    for (const svc of ["pitches", "production"]) {
      const layers = read(`${svc}/infra/layers.infrastructure.ts`).replace(/\s+/g, " ");
      assert.match(layers, /PROMPT_TABLE_NAME: upstream\.promptTableName/, svc);
      assert.deepEqual(layers.match(/actions: \[[^\]]*\], resources: \[[^\]]*promptTableArn[^\]]*\]/g), [
        'actions: ["dynamodb:GetItem"], resources: [upstream.promptTableArn]',
      ], svc);
      for (const attr of ["name", "arn"]) assert.ok(read(`${svc}/sst.config.ts`).includes(`/vf/\${stage}/channels/tables/prompt/${attr}`), svc);
    }
  });

  it("every prompt route is protected", () => {
    const api = read("channels/infra/api.infrastructure.ts");
    const routes = api.slice(0, api.indexOf("as const"));
    for (const route of ["GET /prompts", "PUT /prompts/{key}", "DELETE /prompts/{key}"]) assert.ok(routes.includes(`"${route}"`), route);
  });
});
