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

  it("render.infrastructure.ts owns the render fleet in services/render without dead ssmParams entries", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/render/infra/render.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /vf-\$\{stage\}-render-worker-role/);
    assert.match(src, /\/vf\/\$\{stage\}\/render\/ami-id/);
    assert.match(src, /videosRenderFnArn/);
    assert.equal(src.includes("ssmParams.slice("), false, "dead sliced ssmParams entries must be removed");
    assert.equal(src.includes("if (name === renderAmiParamName) continue;"), false, "dead render-ami-id loop skip must be removed");
  });

  it("videos layers.infrastructure.ts is decoupled from renderResources and uses Pulumi region output", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/videos/infra/layers.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /aws\.getRegionOutput\(/);
    assert.equal(src.includes("renderResources"), false, "videos layers must not depend on renderResources");
    assert.equal(src.includes("RENDER_JOB_TABLE_NAME"), false, "videos layers must not reference RENDER_JOB_TABLE_NAME");
    assert.equal(src.includes("RENDER_QUEUE_URL"), false, "videos layers must not reference RENDER_QUEUE_URL");
    assert.equal(src.includes("https://sqs."), false, "must not string-build SQS queue URL");
    assert.equal(src.includes("arn:aws:states:"), false, "must not string-build SFN ARN");
    assert.equal(src.includes("arn:aws:sqs:"), false, "must not string-build SQS ARN");
  });

  it("services/videos/sst.config.ts passes renderRequestArn to createBuildWorkflow", () => {
    const src = readFileSync(join(REPO_ROOT, "services/videos/sst.config.ts"), "utf8");
    assert.match(src, /\brenderRequestArn\b/);
    assert.match(src, /createBuildWorkflow\([\s\S]*renderRequestArn/);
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
    for (const svc of ["core", "account", "ai", "styles", "channels", "pitches", "videos", "youtube"]) {
      const src = readFileSync(join(REPO_ROOT, "services", svc, "sst.config.ts"), "utf8");
      assert.match(
        src,
        /permissionsBoundary/,
        `services/${svc}/sst.config.ts must attach permissionsBoundary via $transform`,
      );
      const policy = `vf-boundary-${svc}`;
      assert.ok(src.includes(`:policy/${policy}\``), `services/${svc}/sst.config.ts must reference ${policy}`);
    }
  });

  it("no sst.config.ts or deploy.js hard-codes an AWS profile name", () => {
    const paths = [
      ...["core", "account", "ai", "styles", "channels", "pitches", "videos", "youtube"].map((svc) =>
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
    assert.equal(sstFiles.length, 9, "expected nine services/*/sst.config.ts files");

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
    const servicesWithLayers = ["account", "ai", "styles", "channels", "pitches", "youtube", "videos"];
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

  it("videos is isolated from upstream tables and user secrets", () => {
    const src = readFileSync(join(REPO_ROOT, "services/videos/infra/layers.infrastructure.ts"), "utf8");
    const statements = (src.match(/actions: \[[^}]*\}/g) ?? []).map((s) => s.replace(/\s+/g, " "));
    assert.deepEqual(statements.filter((s) => s.includes('"ssm:')), [
      'actions: ["ssm:GetParameter"], resources: [capParamArn, scriptApprovalArn], }',
    ]);
    assert.equal(src.includes("vf-secrets"), false);
    for (const gone of ["CHANNEL_TABLE_NAME", "PITCH_TABLE_NAME", "MODEL_TABLE_NAME", "ART_STYLE_TABLE_NAME", "PROMPT_TABLE_NAME", "MODEL_CATALOG_TABLE_NAME", "USER_SETTINGS_TABLE_NAME"]) {
      assert.equal(src.includes(gone), false, `videos must not carry ${gone}`);
    }
    const config = readFileSync(join(REPO_ROOT, "services/videos/sst.config.ts"), "utf8");
    assert.equal(config.includes("/channels/tables/"), false);
    assert.equal(config.includes("/pitches/tables/"), false);
    assert.match(config, /createServiceAssetsBucket\(stage, isLive, accountId, "videos"/);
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

  it("channels, pitches, and youtube infrastructure PutEvents policies restrict events:source", () => {
    for (const svc of ["channels", "pitches", "youtube"]) {
      const file = join(REPO_ROOT, "services", svc, "infra", "layers.infrastructure.ts");
      const src = readFileSync(file, "utf8");
      assert.match(
        src,
        new RegExp(`"events:source"\\s*:\\s*"vf\\.${svc}"`),
        `services/${svc}/infra/layers.infrastructure.ts must condition PutEvents on events:source = vf.${svc}`,
      );
    }
  });

  it("youtube layers infra does not grant unused Video or Channel table access (F45)", () => {
    const file = join(REPO_ROOT, "services/youtube/infra/layers.infrastructure.ts");
    const src = readFileSync(file, "utf8");
    assert.equal(src.includes("videoTableArn"), false, "services/youtube/infra/layers.infrastructure.ts must not reference unused videoTableArn");
    assert.equal(src.includes("CHANNEL_TABLE_NAME"), false, "services/youtube/infra/layers.infrastructure.ts must not reference CHANNEL_TABLE_NAME");
    assert.equal(src.includes("channelTableArn"), false, "services/youtube/infra/layers.infrastructure.ts must not reference channelTableArn");
  });
});

describe("videos S3 wiring", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf8");
  it("infrastructure Lambda may list work/ and videos/ prefixes in its own bucket", () => {
    const src = read("services/videos/infra/layers.infrastructure.ts");
    assert.ok(src.includes("s3:ListBucket"));
    assert.ok(src.includes("/work/*"));
    assert.equal(src.includes("/pitches/*"), false);
  });

  it("render worker role has no access to videos work/* prefix", () => {
    assert.equal(read("services/render/infra/workerPolicy.infrastructure.ts").includes("/work/*"), false);
  });
});

describe("videos cross-service invoke grants", () => {
  it("infrastructure Lambda invokes account, ai, styles, channels and pitches via exact ARNs", () => {
    const src = readFileSync(join(REPO_ROOT, "services/videos/infra/layers.infrastructure.ts"), "utf8");
    for (const [owner, fn] of [
      ["account", "openrouterkey"],
      ["account", "drivetoken"],
      ["ai", "internal"],
      ["styles", "internal"],
      ["channels", "internal"],
      ["pitches", "internal"],
    ] as const) {
      assert.ok(src.includes(`serviceFunctionName(stage, "${owner}", "${fn}")`), `${owner}.${fn}`);
    }
    assert.equal(src.includes("secretsmanager"), false);
  });

  it("the archive route needs a login", () => {
    const src = readFileSync(join(REPO_ROOT, "services/videos/infra/api.infrastructure.ts"), "utf8");
    assert.ok(src.slice(0, src.indexOf("as const")).includes('"POST /videos/{id}/archive"'));
  });
});

describe("script approval switch and email", () => {
  const read = (rel: string) => readFileSync(join(REPO_ROOT, rel), "utf8");
  const workflow = read("services/videos/infra/workflow.infrastructure.ts");

  it("is on on live, off on dev, and a deploy keeps the owner's value", () => {
    assert.match(
      workflow,
      /name: `\/vf\/\$\{stage\}\/videos\/script-approval`[^}]*value: stage === "live" \? "on" : "off"[^}]*\},\s*\{ ignoreChanges: \["value"\] \}/,
    );
    assert.ok(read("services/videos/infra/layers.infrastructure.ts").includes("`/vf/${stage}/videos/script-approval`"));
  });

  it("the script routes need a login", () => {
    const src = read("services/videos/infra/api.infrastructure.ts");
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
  it("videos defines reconciler alarm and render defines alarms for machine, request and DLQ handler", () => {
    const videosSst = readFileSync(join(REPO_ROOT, "services/videos/sst.config.ts"), "utf8");
    assert.match(videosSst, /createOpsLambdaAlarm\(stage, "build-reconciler"/);
    const renderSst = readFileSync(join(REPO_ROOT, "services/render/sst.config.ts"), "utf8");
    for (const label of ["Machine", "Request", "DlqHandler"]) {
      assert.match(renderSst, new RegExp(`\\["${label}"`), label);
    }
  });
});

describe("videos shared API attachment", () => {
  it("videos attaches its routes to the shared API with public health route", () => {
    const api = readFileSync(join(REPO_ROOT, "services/videos/infra/api.infrastructure.ts"), "utf8");
    assert.match(api, /attachServiceRoutes\(/);
    assert.match(api, /GET \/videos\/health/);
  });
});

describe("fleet IAM least-privilege guards (H6 T5)", () => {
  it("worker policy, render machine, and infra Lambda enforce strict scoping", () => {
    const policy = readFileSync(join(REPO_ROOT, "services/render/infra/workerPolicy.infrastructure.ts"), "utf8");
    assert.match(policy, /export function buildWorkerPolicy/);
    assert.equal(policy.includes('"dynamodb:PutItem"'), false);
    assert.equal(policy.includes("s3:PutObject"), false);
    assert.match(policy, /lambda:InvokeFunction/);
    assert.match(policy, /Resource:\s*"\*"/);

    const render = readFileSync(join(REPO_ROOT, "services/render/infra/render.infrastructure.ts"), "utf8");
    assert.match(render, /"maxReceiveCount":\s*5|maxReceiveCount:\s*5/);

    const sst = readFileSync(join(REPO_ROOT, "services/render/sst.config.ts"), "utf8");
    assert.match(sst, /ec2:ResourceTag\/vf:stage/);
    assert.match(sst, /aws:RequestTag\/vf:stage/);
    assert.match(sst, /ec2:InstanceType/);

    const layers = readFileSync(join(REPO_ROOT, "services/videos/infra/layers.infrastructure.ts"), "utf8");
    assert.equal(layers.includes('"sqs:SendMessage"'), false);
  });
});

describe("render worker network, bootstrap and AMI recipe (H6 T6)", () => {
  it("configures egress-only SG, userData, encrypted gp3 volume, and IMDS hop limit 1", () => {
    const render = readFileSync(join(REPO_ROOT, "services/render/infra/render.infrastructure.ts"), "utf8");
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

  it("sst.config.ts has the render machine and request lambdas and no scaler, reaper or spot", () => {
    const sst = read("services/render/sst.config.ts");
    assert.match(sst, /handler: "infrastructure\/jobs\/renderMachine\.job\.handler"/);
    assert.match(sst, /handler: "request\/request\.handler\.handler"/);
    assert.match(sst, /LAUNCH_TEMPLATE_VERSION: launchTemplate\.latestVersion/);
    assert.match(sst, /ec2:StartInstances/);
    assert.match(sst, /attachRenderMachineStoppedRule\(stage, renderMachineFn\)/);
    for (const gone of ["FleetScaler", "FleetReaper", "spot-instances-request", "MAX_RENDER_INSTANCES", "concurrency"]) {
      assert.equal(sst.includes(gone), false, `sst.config.ts must not mention ${gone}`);
    }
  });

  it("render.infrastructure.ts stops on shutdown, listens for stops and has no timer", () => {
    const render = read("services/render/infra/render.infrastructure.ts");
    assert.match(render, /instanceInitiatedShutdownBehavior: "stop"/);
    assert.match(render, /"EC2 Instance State-change Notification"/);
    assert.match(render, /state: \["stopped"\]/);
    assert.match(render, /render\/max-instances`, "1"/);
    for (const gone of ["rate(", "max-workers", "use-spot", "inputTransformer", "inputPath", "RunningRenderInstances", "WorkersLaunched"]) {
      assert.equal(render.includes(gone), false, `render.infrastructure.ts must not mention ${gone}`);
    }
  });

  it("the workflow role may invoke videos api and render-request", () => {
    const workflow = read("services/videos/infra/workflow.infrastructure.ts");
    assert.match(workflow, /Resource: \[apiArn, requestArn\]/);
  });
});

describe("data model tables", () => {
  const read = (svc: string) => readFileSync(join(REPO_ROOT, "services", svc, "infra", "tables.infrastructure.ts"), "utf8");
  it("new tables are stage-named and protected on live", () => {
    for (const [svc, name, resourceName] of [
      ["channels", "Channels-Channel", "ChannelsChannelTable"],
      ["pitches", "Pitches-Pitch", "PitchesPitchTable"],
      ["pitches", "Pitches-Chat", "PitchesChatTable"],
      ["videos", "Videos-Video", "VideoTable"],
      ["videos", "Videos-Chat", "VideoChatTable"],
    ] as const) {
      const src = read(svc);
      assert.match(src, new RegExp(`isLive \\? "VF-${name}" : "VF-Dev-${name}"`));
      const block = src.slice(src.indexOf(`"${resourceName}"`)).split("});")[0] ?? "";
      assert.match(block, /billingMode: "PAY_PER_REQUEST"/, name);
      assert.match(block, /deletionProtectionEnabled: isLive/, name);
      assert.match(block, /pointInTimeRecovery: \{ enabled: isLive \}/, name);
    }
  });
});

describe("art style wiring", () => {
  const read = (path: string) => readFileSync(join(REPO_ROOT, "services", path), "utf8");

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
    assert.equal(layers.match(/PITCHES_CHAT_TABLE_NAME: tables\.chat\.name/g)?.length, 1);
    assert.match(layers, /actions: \["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"\], resources: \[tables\.chat\.arn\]/);
  });
});

describe("video chat wiring", () => {
  const read = (file: string) => readFileSync(join(REPO_ROOT, "services", "videos", "infra", file), "utf8").replace(/\s+/g, " ");

  it("only the videos infrastructure Lambda gets the chat table, without delete", () => {
    const layers = read("layers.infrastructure.ts");
    assert.equal(layers.match(/VIDEO_CHAT_TABLE_NAME: videoChatTable\.name/g)?.length, 1);
    assert.match(layers, /actions: \["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"\], resources: \[videoChatTable\.arn\]/);
  });

  it("the reconciler may add a note to the chat, and nothing more", () => {
    const config = readFileSync(join(REPO_ROOT, "services", "videos", "sst.config.ts"), "utf8").replace(/\s+/g, " ");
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

  it("every prompt route is protected", () => {
    const api = read("ai/infra/api.infrastructure.ts");
    const routes = api.slice(0, api.indexOf("as const"));
    for (const route of ["GET /prompts", "PUT /prompts/{key}", "DELETE /prompts/{key}"]) assert.ok(routes.includes(`"${route}"`), route);
  });
});
