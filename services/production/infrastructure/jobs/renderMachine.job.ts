// External AWS SDK clients
import { EC2Client } from "@aws-sdk/client-ec2";
import { SQSClient } from "@aws-sdk/client-sqs";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared config loader, typed errors, logger, and stage resolver
import { ConfigError, EnvKey, loadConfig, logger, requireStage, type Stage } from "@vf/shared";

// Single render machine operations and pure decision
import {
  ALLOWED_INSTANCE_TYPES,
  createRenderMachine,
  decideMachineAction,
  findRenderMachines,
  getRenderQueueCounts,
  startRenderMachine,
  tagRenderMachine,
  terminateRenderMachine,
  type AllowedInstanceType,
  type MachineAction,
  type RenderMachine,
} from "@vf/production/infrastructure/fleet/fleet.ops";

// Restarts allowed per window before a crash-looping machine is left stopped
export const RESTART_LIMIT = 4;
export const RESTART_WINDOW_MS = 3_600_000;

const RESTARTS_TAG = "vf:restarts";

export type RenderMachineEvent =
  | { source: "workflow" }
  | { "detail-type": string; detail: { "instance-id": string; state: string } };

export interface RenderMachineSettings {
  amiId: string;
  maxInstances: number;
  instanceType?: AllowedInstanceType;
}

export interface RenderMachineDeps {
  listMachines(): Promise<RenderMachine[]>;
  getQueueCounts(): Promise<{ visible: number; inFlight: number }>;
  getSettings(): Promise<RenderMachineSettings>;
  launchTemplateVersion: string;
  create(input: { amiId: string; instanceType?: AllowedInstanceType; previousId?: string }): Promise<{ instanceId: string }>;
  start(instanceId: string): Promise<void>;
  terminate(instanceId: string): Promise<void>;
  setTag(instanceId: string, key: string, value: string): Promise<void>;
}

// The setting that forbids running a machine, if any
function findBlocker(settings: RenderMachineSettings): ConfigError | undefined {
  if (settings.maxInstances === 0) {
    return new ConfigError("Rendering is disabled (max-instances is 0)", ["max-instances"]);
  }
  const amiId = settings.amiId.trim();
  if (!amiId || amiId === "unconfigured") {
    return new ConfigError('Render worker AMI is not configured (render-ami-id is "unconfigured")', [
      "render-ami-id",
    ]);
  }
  return undefined;
}

// Decide from the machines EC2 reports and carry the decision out
async function applyMachineAction(
  deps: RenderMachineDeps,
  settings: RenderMachineSettings,
  machines: RenderMachine[],
): Promise<{ action: MachineAction["action"] }> {
  const amiId = settings.amiId.trim();
  const decision = decideMachineAction({ machines, amiId, launchTemplateVersion: deps.launchTemplateVersion });
  const create = (previousId?: string) =>
    deps.create({
      amiId,
      ...(settings.instanceType ? { instanceType: settings.instanceType } : {}),
      ...(previousId ? { previousId } : {}),
    });

  if (decision.action === "start") {
    await deps.start(decision.instanceId);
  } else if (decision.action === "replace") {
    await deps.terminate(decision.instanceId);
    await create(decision.instanceId);
  } else if (decision.action === "create") {
    await create(decision.previousId);
  }
  return { action: decision.action };
}

// Workflow request: make sure the render machine is up, failing loudly when it cannot be
export async function ensureRenderMachine(deps: RenderMachineDeps): Promise<{ action: MachineAction["action"] }> {
  const settings = await deps.getSettings();
  const blocker = findBlocker(settings);
  if (blocker) throw blocker;
  return applyMachineAction(deps, settings, await deps.listMachines());
}

// Machine stopped: bring it back if jobs are still waiting, up to the restart limit
export async function onMachineStopped(
  deps: RenderMachineDeps,
  instanceId: string,
  nowMs: number,
): Promise<{ action: MachineAction["action"] }> {
  const machines = await deps.listMachines();
  const stopped = machines.find((m) => m.instanceId === instanceId);
  if (!stopped) return { action: "none" };

  const queue = await deps.getQueueCounts();
  if (queue.visible + queue.inFlight === 0) return { action: "none" };

  const settings = await deps.getSettings();
  if (findBlocker(settings)) return { action: "none" };

  const restarts = (stopped.tags[RESTARTS_TAG] ?? "")
    .split(",")
    .map(Number)
    .filter((at) => at > 0 && nowMs - at < RESTART_WINDOW_MS);
  if (restarts.length >= RESTART_LIMIT) throw new Error("render machine restart limit reached");

  await deps.setTag(instanceId, RESTARTS_TAG, [...restarts, nowMs].join(","));
  return applyMachineAction(deps, settings, machines);
}

// Validate SSM instance type against ALLOWED_INSTANCE_TYPES
function validateInstanceType(raw: string | undefined): AllowedInstanceType | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return ALLOWED_INSTANCE_TYPES.find((t) => t === trimmed);
}

// Parse a non-negative integer SSM setting; return fallback when unset, 0 (fail-safe) when malformed
function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== raw.trim()) {
    return 0;
  }
  return parsed;
}

async function readOptionalParam(ssm: SSMClient, name: string): Promise<string | undefined> {
  try {
    const res = await ssm.send(new GetParameterCommand({ Name: name }));
    return res.Parameter?.Value;
  } catch (err) {
    if (err instanceof Error && err.name === "ParameterNotFound") return undefined;
    throw err;
  }
}

let cachedDeps: RenderMachineDeps | undefined;

function getDefaultDeps(): RenderMachineDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    [EnvKey.RenderQueueUrl]: { required: true },
    [EnvKey.LaunchTemplateId]: { required: true },
    [EnvKey.LaunchTemplateVersion]: { required: true },
    [EnvKey.Stage]: { required: true },
  });
  const stage: Stage = requireStage(config[EnvKey.Stage]);
  const ec2 = new EC2Client({});
  const sqs = new SQSClient({});
  const ssm = new SSMClient({});

  cachedDeps = {
    listMachines: () => findRenderMachines(ec2, { stage }),
    getQueueCounts: () => getRenderQueueCounts(sqs, config[EnvKey.RenderQueueUrl]),
    getSettings: async () => {
      const [amiId, maxInstances, rawInstanceType] = await Promise.all([
        readOptionalParam(ssm, `/vf/${stage}/production/render-ami-id`),
        readOptionalParam(ssm, `/vf/${stage}/render/max-instances`),
        readOptionalParam(ssm, `/vf/${stage}/render/instance-type`),
      ]);
      const instanceType = validateInstanceType(rawInstanceType);
      return {
        amiId: amiId ?? "unconfigured",
        maxInstances: parseNonNegativeInt(maxInstances, 1),
        ...(instanceType ? { instanceType } : {}),
      };
    },
    launchTemplateVersion: config[EnvKey.LaunchTemplateVersion],
    create: (input) =>
      createRenderMachine(ec2, {
        ...input,
        launchTemplateId: config[EnvKey.LaunchTemplateId],
        launchTemplateVersion: config[EnvKey.LaunchTemplateVersion],
        stage,
        nowMs: Date.now(),
      }),
    start: (instanceId) => startRenderMachine(ec2, instanceId),
    terminate: (instanceId) => terminateRenderMachine(ec2, instanceId),
    setTag: (instanceId, key, value) => tagRenderMachine(ec2, instanceId, key, value),
  };
  return cachedDeps;
}

// Invoked by the build workflow and by the EC2 "stopped" state-change event
export async function handler(event: RenderMachineEvent): Promise<{ action: MachineAction["action"] }> {
  const deps = getDefaultDeps();
  const result =
    "source" in event
      ? await ensureRenderMachine(deps)
      : await onMachineStopped(deps, event.detail["instance-id"], Date.now());
  if (result.action !== "none") logger.info("Render machine updated", { action: result.action });
  return result;
}
