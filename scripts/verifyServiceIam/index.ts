// Node built-in URL helper for main-module guard
import { fileURLToPath } from "node:url";

// External AWS SDKs for IAM policy simulation and Lambda role lookup
import { IAMClient, SimulatePrincipalPolicyCommand } from "@aws-sdk/client-iam";
import { GetFunctionConfigurationCommand, LambdaClient } from "@aws-sdk/client-lambda";

// Shared service registry, runtime naming, and CLI helpers
import { serviceFunctionName } from "@vf/runtime";
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import { SERVICE_CALLS, SERVICE_NAMES, type ServiceName, type Stage } from "@vf/shared";

// One representative DynamoDB table base name per table-owning service (core owns none)
export const SERVICE_PRIMARY_TABLES: Partial<Record<ServiceName, string>> = {
  account: "Account-Settings",
  ai: "Ai-Selection",
  styles: "Styles-Style",
  channels: "Channels-Channel",
  pitches: "Pitches-Pitch",
  videos: "Videos-Video",
  render: "Render-Job",
  youtube: "Youtube-Link",
};

export interface ServiceIamSimulationCase {
  label: string;
  role: string;
  actions: string[];
  resources: string[];
  expect: "implicitDeny";
}

// Build IAM SimulatePrincipalPolicy deny assertions for every service role
export function buildServiceIamSimulations(
  stage: Stage,
  accountId: string,
  region: string,
  roleArns: Partial<Record<ServiceName, string>>,
): ServiceIamSimulationCase[] {
  if (stage !== "dev" && stage !== "live") {
    throw new Error(`Invalid stage: ${String(stage)}`);
  }
  const tablePrefix = stage === "live" ? "VF" : "VF-Dev";
  const cases: ServiceIamSimulationCase[] = [];

  for (const service of SERVICE_NAMES) {
    const role = roleArns[service];
    if (!role) continue;

    // Cross-service DynamoDB access must be denied for every other service's table
    for (const other of SERVICE_NAMES) {
      if (other === service) continue;
      const tableBase = SERVICE_PRIMARY_TABLES[other];
      if (!tableBase) continue;
      const tableName = `${tablePrefix}-${tableBase}`;
      cases.push({
        label: `${service} dynamodb:GetItem on ${tableName} denied`,
        role,
        actions: ["dynamodb:GetItem"],
        resources: [`arn:aws:dynamodb:${region}:${accountId}:table/${tableName}`],
        expect: "implicitDeny",
      });
    }

    // Cross-service Lambda invoke must be denied for every unlisted function
    for (const call of SERVICE_CALLS) {
      if (call.owner === service) continue;
      const isStateMachineOnly = call.owner === "render" && call.fn === "request";
      if (call.callers.includes(service) && !isStateMachineOnly) continue;
      const fnName = serviceFunctionName(stage, call.owner, call.fn);
      cases.push({
        label: `${service} lambda:InvokeFunction on ${fnName} denied`,
        role,
        actions: ["lambda:InvokeFunction"],
        resources: [`arn:aws:lambda:${region}:${accountId}:function:${fnName}`],
        expect: "implicitDeny",
      });
    }
  }

  return cases;
}

// The function whose role stands for a service; core has only its sign-in guard
export function representativeFunctionName(stage: Stage, service: ServiceName): string {
  return serviceFunctionName(stage, service, service === "core" ? "auth-guard" : "infrastructure");
}

// Resolve the execution role ARN of each service's representative Lambda
async function resolveServiceRoleArns(
  lambda: LambdaClient,
  stage: Stage,
): Promise<{ accountId: string; roleArns: Partial<Record<ServiceName, string>> }> {
  const roleArns: Partial<Record<ServiceName, string>> = {};
  let accountId = "";

  for (const service of SERVICE_NAMES) {
    const fnName = representativeFunctionName(stage, service);
    const res = await lambda.send(new GetFunctionConfigurationCommand({ FunctionName: fnName }));
    if (!res.Role) throw new Error(`Missing role on Lambda function ${fnName}`);
    roleArns[service] = res.Role;
    if (!accountId) {
      const match = /^arn:aws:iam::(\d{12}):/.exec(res.Role);
      if (match?.[1]) accountId = match[1];
    }
  }

  if (!accountId) throw new Error("Could not parse account ID from any service role ARN");
  return { accountId, roleArns };
}

async function main(): Promise<void> {
  const stage = parseStageArg();
  const region = process.env.AWS_REGION ?? "eu-west-1";
  const iam = new IAMClient({ region });
  const lambda = new LambdaClient({ region });

  const { accountId, roleArns } = await resolveServiceRoleArns(lambda, stage);
  const cases = buildServiceIamSimulations(stage, accountId, region, roleArns);
  let mismatches = 0;

  process.stdout.write(`| Case | Expected | Actual | Status |\n|---|---|---|---|\n`);
  for (const c of cases) {
    const sim = await iam.send(
      new SimulatePrincipalPolicyCommand({
        PolicySourceArn: c.role,
        ActionNames: c.actions,
        ResourceArns: c.resources,
      }),
    );
    const decisions = (sim.EvaluationResults ?? []).map((r) => r.EvalDecision ?? "unknown");
    const ok = decisions.length > 0 && decisions.every((d) => d === c.expect);
    if (!ok) mismatches += 1;
    process.stdout.write(`| ${c.label} | ${c.expect} | ${decisions.join(", ")} | ${ok ? "PASS" : "FAIL"} |\n`);
  }

  if (mismatches > 0) {
    process.stderr.write(`\n${mismatches} service IAM isolation mismatch(es) found.\n`);
    process.exit(1);
  }
}

const arg1 = process.argv[1];
const isMain =
  arg1 !== undefined &&
  fileURLToPath(import.meta.url).endsWith(arg1.replace(/^.*\//, ""));
if (isMain && arg1.includes("verifyServiceIam")) {
  runScriptMain(main);
}
