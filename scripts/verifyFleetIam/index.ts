// Node built-in URL helper for main-module guard
import { fileURLToPath } from "node:url";

// External AWS IAM SDK for policy simulation and Spot service-linked role check
import {
  GetRoleCommand,
  IAMClient,
  SimulatePrincipalPolicyCommand,
} from "@aws-sdk/client-iam";

// Shared stage type and CLI helpers
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import type { Stage } from "@vf/shared";

export interface FleetRoleArns {
  worker: string;
  scaler: string;
  reaper: string;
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

// Build IAM SimulatePrincipalPolicy test cases for render worker, scaler, and reaper roles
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
  const bucket = stage === "live" ? `vf-assets-${accountId}` : `vf-dev-assets-${accountId}`;
  const jobTable = stage === "live" ? "VF-RenderJob" : "VF-Dev-RenderJob";
  const stateMachine = stage === "live" ? "vf-build-video" : "vf-dev-build-video";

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
      label: "worker s3:PutObject on videos/<c>/<v>/render/final.mp4",
      role: roleArns.worker,
      actions: ["s3:PutObject"],
      resources: [`arn:aws:s3:::${bucket}/videos/01J00000000000000000000000/01J00000000000000000000001/render/final.mp4`],
      expect: "allowed",
    },
    {
      label: "worker s3:PutObject on videos/<c>/<v>/thumb.png",
      role: roleArns.worker,
      actions: ["s3:PutObject"],
      resources: [`arn:aws:s3:::${bucket}/videos/01J00000000000000000000000/01J00000000000000000000001/thumb.png`],
      expect: "implicitDeny",
    },
    {
      label: "worker s3:PutObject on work/x",
      role: roleArns.worker,
      actions: ["s3:PutObject"],
      resources: [`arn:aws:s3:::${bucket}/work/x`],
      expect: "implicitDeny",
    },
    {
      label: "worker dynamodb:PutItem on RenderJob",
      role: roleArns.worker,
      actions: ["dynamodb:PutItem"],
      resources: [`arn:aws:dynamodb:${region}:${accountId}:table/${jobTable}`],
      expect: "implicitDeny",
    },
    {
      label: "scaler ec2:RunInstances c7g.xlarge with stage+role tags",
      role: roleArns.scaler,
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
      label: "scaler ec2:RunInstances m5.24xlarge denied",
      role: roleArns.scaler,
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
      label: `reaper ec2:TerminateInstances wrong stage (${otherStage}) denied`,
      role: roleArns.reaper,
      actions: ["ec2:TerminateInstances"],
      resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
      expect: "implicitDeny",
      contextEntries: [
        { ContextKeyName: "ec2:ResourceTag/vf:role", ContextKeyValues: ["render-worker"], ContextKeyType: "string" },
        { ContextKeyName: "ec2:ResourceTag/vf:stage", ContextKeyValues: [otherStage], ContextKeyType: "string" },
      ],
    },
  ];
}

async function resolveRoleArn(iam: IAMClient, name: string): Promise<string> {
  const res = await iam.send(new GetRoleCommand({ RoleName: name }));
  const arn = res.Role?.Arn;
  if (!arn) throw new Error(`Missing ARN for IAM role ${name}`);
  return arn;
}

async function main(): Promise<void> {
  const stage = parseStageArg();
  const region = process.env.AWS_REGION ?? "eu-west-1";
  const iam = new IAMClient({ region });

  const worker = await resolveRoleArn(iam, `vf-${stage}-render-worker-role`);
  const accountMatch = /^arn:aws:iam::(\d{12}):/.exec(worker);
  if (!accountMatch?.[1]) throw new Error(`Could not parse account ID from ${worker}`);
  const accountId = accountMatch[1];

  const scaler = await resolveRoleArn(iam, `vf-${stage}-fleet-scaler-role`);
  const reaper = await resolveRoleArn(iam, `vf-${stage}-fleet-reaper-role`);

  const cases = buildSimulationRequests(stage, accountId, region, { worker, scaler, reaper });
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

  let spotSlrPresent: boolean;
  try {
    await iam.send(new GetRoleCommand({ RoleName: "AWSServiceRoleForEC2Spot" }));
    spotSlrPresent = true;
  } catch {
    spotSlrPresent = false;
  }
  if (spotSlrPresent) {
    process.stdout.write("\nAWSServiceRoleForEC2Spot: PRESENT\n");
  } else {
    process.stdout.write(
      "\nAWSServiceRoleForEC2Spot: MISSING\n" +
        "Run once per AWS account:\n" +
        "  aws iam create-service-linked-role --aws-service-name spot.amazonaws.com\n",
    );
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
