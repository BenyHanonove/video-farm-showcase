// Node built-in URL helper for main-module guard
import { fileURLToPath } from "node:url";

// External AWS SDKs for policy simulation and the render machine role lookup
import {
  GetRoleCommand,
  IAMClient,
  SimulatePrincipalPolicyCommand,
} from "@aws-sdk/client-iam";
import { GetFunctionConfigurationCommand, LambdaClient } from "@aws-sdk/client-lambda";

// Shared stage type and CLI helpers
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import type { Stage } from "@vf/shared";

export interface FleetRoleArns {
  worker: string;
  machine: string;
}

export interface SimulationRequestCase {
  label: string;
  role: string;
  actions: string[];
  resources: string[];
  expect: "allowed" | "implicitDeny";
  contextEntries?: Array<{
    ContextKeyName: string;
    ContextKeyValues: string[];
    ContextKeyType: "string";
  }>;
}

// Build IAM SimulatePrincipalPolicy test cases for render worker and render machine roles
export function buildSimulationRequests(
  stage: Stage,
  accountId: string,
  region: string,
  roleArns: FleetRoleArns,
): SimulationRequestCase[] {
  if (stage !== "dev" && stage !== "live") {
    throw new Error(`Invalid stage: ${String(stage)}`);
  }
  const otherStage: Stage = stage === "dev" ? "live" : "dev";
  const bucket = `vf-${stage}-render-assets-${accountId}`;
  const videosBucket = `vf-${stage}-videos-assets-${accountId}`;
  const jobTable = stage === "live" ? "VF-Render-Job" : "VF-Dev-Render-Job";
  const stateMachine = stage === "live" ? "vf-build-video" : "vf-dev-build-video";
  const videosRenderFn = stage === "live" ? "vf-videos-render" : "vf-dev-videos-render";
  // Context of an instance tagged as the given stage's render machine
  const machineTags = (tagStage: Stage): NonNullable<SimulationRequestCase["contextEntries"]> => [
    { ContextKeyName: "ec2:ResourceTag/vf:role", ContextKeyValues: ["render-worker"], ContextKeyType: "string" },
    { ContextKeyName: "ec2:ResourceTag/vf:stage", ContextKeyValues: [tagStage], ContextKeyType: "string" },
  ];

  return [
    {
      label: "worker states:SendTask* on state machine ARN",
      role: roleArns.worker,
      actions: ["states:SendTaskSuccess", "states:SendTaskFailure", "states:SendTaskHeartbeat"],
      resources: [`arn:aws:states:${region}:${accountId}:stateMachine:${stateMachine}`],
      expect: "allowed",
    },
    {
      label: "worker states:SendTask* on *",
      role: roleArns.worker,
      actions: ["states:SendTaskSuccess", "states:SendTaskFailure", "states:SendTaskHeartbeat"],
      resources: ["*"],
      expect: "allowed",
    },
    {
      label: "worker lambda:InvokeFunction on videos-render",
      role: roleArns.worker,
      actions: ["lambda:InvokeFunction"],
      resources: [`arn:aws:lambda:${region}:${accountId}:function:${videosRenderFn}`],
      expect: "allowed",
    },
    {
      label: "worker s3:PutObject on videos bucket final.mp4 denied",
      role: roleArns.worker,
      actions: ["s3:PutObject"],
      resources: [`arn:aws:s3:::${videosBucket}/videos/01J00000000000000000000000/01J00000000000000000000001/render/final.mp4`],
      expect: "implicitDeny",
    },
    {
      label: "worker s3:PutObject on render bucket denied",
      role: roleArns.worker,
      actions: ["s3:PutObject"],
      resources: [`arn:aws:s3:::${bucket}/work/x`],
      expect: "implicitDeny",
    },
    {
      label: "worker dynamodb:PutItem on Render-Job denied",
      role: roleArns.worker,
      actions: ["dynamodb:PutItem"],
      resources: [`arn:aws:dynamodb:${region}:${accountId}:table/${jobTable}`],
      expect: "implicitDeny",
    },
    {
      label: "machine ec2:RunInstances c7g.xlarge with stage+role tags",
      role: roleArns.machine,
      actions: ["ec2:RunInstances"],
      resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
      expect: "allowed",
      contextEntries: [
        { ContextKeyName: "ec2:InstanceType", ContextKeyValues: ["c7g.xlarge"], ContextKeyType: "string" },
        { ContextKeyName: "aws:RequestTag/vf:stage", ContextKeyValues: [stage], ContextKeyType: "string" },
        { ContextKeyName: "aws:RequestTag/vf:role", ContextKeyValues: ["render-worker"], ContextKeyType: "string" },
      ],
    },
    {
      label: "machine ec2:RunInstances m5.24xlarge denied",
      role: roleArns.machine,
      actions: ["ec2:RunInstances"],
      resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
      expect: "implicitDeny",
      contextEntries: [
        { ContextKeyName: "ec2:InstanceType", ContextKeyValues: ["m5.24xlarge"], ContextKeyType: "string" },
        { ContextKeyName: "aws:RequestTag/vf:stage", ContextKeyValues: [stage], ContextKeyType: "string" },
        { ContextKeyName: "aws:RequestTag/vf:role", ContextKeyValues: ["render-worker"], ContextKeyType: "string" },
      ],
    },
    {
      label: "machine ec2:StartInstances own render machine",
      role: roleArns.machine,
      actions: ["ec2:StartInstances"],
      resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
      expect: "allowed",
      contextEntries: machineTags(stage),
    },
    {
      label: `machine ec2:StartInstances wrong stage (${otherStage}) denied`,
      role: roleArns.machine,
      actions: ["ec2:StartInstances"],
      resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
      expect: "implicitDeny",
      contextEntries: machineTags(otherStage),
    },
    {
      label: `machine ec2:TerminateInstances wrong stage (${otherStage}) denied`,
      role: roleArns.machine,
      actions: ["ec2:TerminateInstances"],
      resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
      expect: "implicitDeny",
      contextEntries: machineTags(otherStage),
    },
  ];
}

async function resolveRoleArn(iam: IAMClient, name: string): Promise<string> {
  const res = await iam.send(new GetRoleCommand({ RoleName: name }));
  const arn = res.Role?.Arn;
  if (!arn) throw new Error(`Missing ARN for IAM role ${name}`);
  return arn;
}

// SST generates the role name, so read it from the render machine function itself
async function resolveMachineRoleArn(lambda: LambdaClient, stage: Stage): Promise<string> {
  const name = stage === "live" ? "vf-render-machine" : "vf-dev-render-machine";
  const res = await lambda.send(new GetFunctionConfigurationCommand({ FunctionName: name }));
  if (!res.Role) throw new Error(`Missing role on Lambda function ${name}`);
  return res.Role;
}

async function main(): Promise<void> {
  const stage = parseStageArg();
  const region = process.env.AWS_REGION ?? "eu-west-1";
  const iam = new IAMClient({ region });

  const worker = await resolveRoleArn(iam, `vf-${stage}-render-worker-role`);
  const accountMatch = /^arn:aws:iam::(\d{12}):/.exec(worker);
  if (!accountMatch?.[1]) throw new Error(`Could not parse account ID from ${worker}`);
  const accountId = accountMatch[1];

  const machine = await resolveMachineRoleArn(new LambdaClient({ region }), stage);

  const cases = buildSimulationRequests(stage, accountId, region, { worker, machine });
  let mismatches = 0;

  process.stdout.write(`| Case | Expected | Actual | Status |\n|---|---|---|---|\n`);
  for (const c of cases) {
    const sim = await iam.send(
      new SimulatePrincipalPolicyCommand({
        PolicySourceArn: c.role,
        ActionNames: c.actions,
        ResourceArns: c.resources,
        ContextEntries: c.contextEntries,
      }),
    );
    const decisions = (sim.EvaluationResults ?? []).map((r) => r.EvalDecision ?? "unknown");
    const ok = decisions.length > 0 && decisions.every((d) => d === c.expect);
    if (!ok) mismatches += 1;
    process.stdout.write(`| ${c.label} | ${c.expect} | ${decisions.join(", ")} | ${ok ? "PASS" : "FAIL"} |\n`);
  }

  if (mismatches > 0) {
    process.stderr.write(`\n${mismatches} IAM simulation mismatch(es) found.\n`);
    process.exit(1);
  }
}

const arg1 = process.argv[1];
const isMain =
  arg1 !== undefined &&
  fileURLToPath(import.meta.url).endsWith(arg1.replace(/^.*\//, ""));
if (isMain && arg1.includes("verifyFleetIam")) {
  runScriptMain(main);
}
