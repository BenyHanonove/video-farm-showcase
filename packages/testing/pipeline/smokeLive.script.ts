// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// External AWS Cognito, EC2, and SSM SDK clients
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { DescribeInstancesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared structured logger, JSON parser, and live checks
import { EnvKey, logger, parseJsonValue, type JsonObject } from "@vf/shared";
import {
  MODEL_STEPS,
  validateDefaults,
} from "@vf/core/infra/defaultModels.infrastructure";
import { assertOwnerHasMfa } from "@vf/testing/pipeline/mfaCheck.script";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const PLACEHOLDER_EMAIL = "unconfigured@example.com";
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

// Service APIs verified on live smoke runs
const LIVE_API_CHECKS: Array<{ service: string; ssmParam: string; protectedPath: string }> = [
  { service: "channels", ssmParam: "/vf/live/channels/api-url", protectedPath: "/channels" },
  { service: "pitches", ssmParam: "/vf/live/pitches/api-url", protectedPath: "/pitches" },
  { service: "production", ssmParam: "/vf/live/production/api-url", protectedPath: "/videos" },
  { service: "insights", ssmParam: "/vf/live/insights/api-url", protectedPath: "/insights/summary" },
];

export interface SmokeCheckResult {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface SmokeRunDeps {
  getParam?: (name: string) => Promise<string | null>;
  countRunningWorkers?: () => Promise<number>;
  fetchFn?: (url: string, timeoutMs: number) => Promise<{ status: number }>;
  checkMfa?: () => Promise<void>;
  checkModelDefaults?: () => Promise<void>;
}

// Verify the allowed-emails list contains exactly one non-empty, non-placeholder entry
export function validateAllowedEmailsCount(raw: string): boolean {
  const entries = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (entries.length !== 1) return false;
  return entries[0]!.toLowerCase() !== PLACEHOLDER_EMAIL;
}

// Throw a single consolidated error listing every failed smoke check
export function assertSmokeResults(results: SmokeCheckResult[]): void {
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) return;
  const lines = failed.map((r) => (r.detail ? `${r.name}: ${r.detail}` : r.name));
  throw new Error(`Live smoke checks failed (${failed.length}):\n- ${lines.join("\n- ")}`);
}

// Fetch wrapper with a mandatory AbortSignal timeout
export async function fetchWithTimeout(
  url: string,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<{ status: number }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  return { status: res.status };
}

// Safely read an optional SSM parameter value
async function getOptionalParam(
  ssm: Pick<SSMClient, "send">,
  name: string,
): Promise<string | null> {
  try {
    const res = await ssm.send(new GetParameterCommand({ Name: name }));
    return res.Parameter?.Value ?? null;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "ParameterNotFound") return null;
    throw err;
  }
}

// Verify all 11 /vf/live/defaults/<step> parameters are valid non-mock configs
export async function assertLiveModelDefaults(ssm: Pick<SSMClient, "send">): Promise<void> {
  const defaultsObj: JsonObject = {};
  for (const step of MODEL_STEPS) {
    const paramName = `/vf/live/defaults/${step}`;
    const raw = await getOptionalParam(ssm, paramName);
    if (raw === null) {
      throw new Error(`Missing SSM parameter ${paramName}`);
    }
    try {
      defaultsObj[step] = parseJsonValue(raw);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid JSON in SSM parameter ${paramName}: ${msg}`, { cause: err });
    }
  }
  validateDefaults(defaultsObj, "live");
}

// Count running or pending EC2 render workers
async function countLiveRenderWorkers(ec2: EC2Client): Promise<number> {
  const res = await ec2.send(
    new DescribeInstancesCommand({
      Filters: [
        { Name: "tag:vf:role", Values: ["render-worker"] },
        { Name: "instance-state-name", Values: ["pending", "running"] },
      ],
    }),
  );
  let count = 0;
  for (const reservation of res.Reservations ?? []) {
    count += (reservation.Instances ?? []).length;
  }
  return count;
}

// Run fail-closed, read-only smoke checks against the deployed live stage
export async function runLiveSmoke(stage: string, deps?: SmokeRunDeps): Promise<void> {
  if (stage !== "live") {
    throw new Error(`test:smoke expects --stage live, got "${stage}"`);
  }

  const ssm = deps?.getParam ? null : new SSMClient({ region: REGION });
  const ec2 = deps?.countRunningWorkers ? null : new EC2Client({ region: REGION });
  const getParam = deps?.getParam ?? ((name: string) => getOptionalParam(ssm!, name));
  const countRunningWorkers = deps?.countRunningWorkers ?? (() => countLiveRenderWorkers(ec2!));
  const fetchFn = deps?.fetchFn ?? fetchWithTimeout;

  const results: SmokeCheckResult[] = [];

  // Check 1: allowed-emails allowlist has exactly one non-placeholder email
  const allowedRaw = await getParam("/vf/live/auth/allowed-emails");
  if (allowedRaw === null) {
    results.push({
      name: "ssm:/vf/live/auth/allowed-emails",
      ok: false,
      detail: "missing SSM parameter",
    });
  } else if (!validateAllowedEmailsCount(allowedRaw)) {
    results.push({
      name: "ssm:/vf/live/auth/allowed-emails",
      ok: false,
      detail: "must contain exactly one non-placeholder email on live",
    });
  } else {
    results.push({ name: "ssm:/vf/live/auth/allowed-emails", ok: true });
    process.stdout.write("PASS: /vf/live/auth/allowed-emails has exactly one valid entry.\n");
  }

  // Check 1b: live Cognito owner(s) have TOTP MFA enabled
  if (deps === undefined || deps.checkMfa !== undefined) {
    try {
      if (deps?.checkMfa) {
        await deps.checkMfa();
      } else {
        const userPoolId = await getParam("/vf/live/cognito/user-pool-id");
        if (!userPoolId) {
          throw new Error("Missing SSM parameter /vf/live/cognito/user-pool-id");
        }
        const cognito = new CognitoIdentityProviderClient({ region: REGION });
        await assertOwnerHasMfa(cognito, userPoolId);
      }
      results.push({ name: "cognito:totp-mfa", ok: true });
      process.stdout.write("PASS: live Cognito user(s) have TOTP MFA enabled.\n");
    } catch (err: unknown) {
      results.push({
        name: "cognito:totp-mfa",
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Check 1c: all 11 /vf/live/defaults/<step> parameters are valid non-mock configs
  if (deps === undefined || deps.checkModelDefaults !== undefined) {
    try {
      if (deps?.checkModelDefaults) {
        await deps.checkModelDefaults();
      } else {
        await assertLiveModelDefaults(ssm!);
      }
      results.push({ name: "ssm:/vf/live/defaults/*", ok: true });
      process.stdout.write("PASS: all 11 /vf/live/defaults/<step> parameters use non-mock providers.\n");
    } catch (err: unknown) {
      results.push({
        name: "ssm:/vf/live/defaults/*",
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Check 2: every service API URL exists in SSM, responds 200 on /health, and 401 unauthenticated
  for (const check of LIVE_API_CHECKS) {
    const apiUrl = await getParam(check.ssmParam);
    if (!apiUrl || apiUrl.trim().length === 0) {
      results.push({
        name: `ssm:${check.ssmParam}`,
        ok: false,
        detail: "missing SSM parameter",
      });
      continue;
    }

    const base = apiUrl.replace(/\/$/, "");
    try {
      const healthRes = await fetchFn(`${base}/health`, DEFAULT_FETCH_TIMEOUT_MS);
      if (healthRes.status === 200) {
        results.push({ name: `${check.service}:health`, ok: true });
        process.stdout.write(`PASS: ${check.service} GET /health returned 200.\n`);
      } else {
        results.push({
          name: `${check.service}:health`,
          ok: false,
          detail: `expected 200, got ${healthRes.status}`,
        });
      }
    } catch (err: unknown) {
      results.push({
        name: `${check.service}:health`,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }

    try {
      const unauthRes = await fetchFn(`${base}${check.protectedPath}`, DEFAULT_FETCH_TIMEOUT_MS);
      if (unauthRes.status === 401) {
        results.push({ name: `${check.service}:auth`, ok: true });
        process.stdout.write(
          `PASS: ${check.service} unauthenticated GET ${check.protectedPath} returned 401.\n`,
        );
      } else {
        results.push({
          name: `${check.service}:auth`,
          ok: false,
          detail: `expected 401 on ${check.protectedPath}, got ${unauthRes.status}`,
        });
      }
    } catch (err: unknown) {
      results.push({
        name: `${check.service}:auth`,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Check 3: no running EC2 render worker instances are left active
  try {
    const runningWorkers = await countRunningWorkers();
    if (runningWorkers === 0) {
      results.push({ name: "ec2:render-workers", ok: true });
      process.stdout.write("PASS: 0 running EC2 render-worker instances.\n");
    } else {
      results.push({
        name: "ec2:render-workers",
        ok: false,
        detail: `expected 0 running render workers, found ${runningWorkers}`,
      });
    }
  } catch (err: unknown) {
    results.push({
      name: "ec2:render-workers",
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  assertSmokeResults(results);
}

// CLI entry point
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("smokeLive.script")) {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : "live";
  void (async () => {
    try {
      await runLiveSmoke(stage);
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
