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
} from "@vf/render/infrastructure/fleet/fleet.ops";

// Restarts allowed per window before a crash-looping machine is left stopped
export const RESTART_LIMIT = 4;
export const RESTART_WINDOW_MS = 3_600_000;

const RESTARTS_TAG = "vf:restarts";

export type RenderMachineEvent =
  | { source: "workflow" }
  | { source: "aws.ec2"; "detail-type": string; time: string; detail: { "instance-id": string; state: string } };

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

// Pure decision for the configured AMI and launch template version
function decide(deps: RenderMachineDeps, settings: RenderMachineSettings, machines: RenderMachine[]): MachineAction {
  return decideMachineAction({
    machines,
    amiId: settings.amiId.trim(),
    launchTemplateVersion: deps.launchTemplateVersion,
  });
}

// Carry out a decided action
async function applyMachineAction(
  deps: RenderMachineDeps,
  settings: RenderMachineSettings,
  decision: MachineAction,
): Promise<{ action: MachineAction["action"] }> {
  const create = (previousId?: string) =>
    deps.create({
      amiId: settings.amiId.trim(),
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
  const machines = await deps.listMachines();
  const decision = decide(deps, settings, machines);
  // A stopping machine cannot be started yet; fail so the workflow retries
  const up = machines.some((m) => m.state === "pending" || m.state === "running");
  if (decision.action === "none" && !up && machines.some((m) => m.state === "stopping")) {
    throw new Error("render machine is still stopping");
  }
  return applyMachineAction(deps, settings, decision);
}

// Machine stopped: bring it back if jobs are still waiting, up to the restart limit
export async function onMachineStopped(
  deps: RenderMachineDeps,
  instanceId: string,
  nowMs: number,
  eventMs: number = nowMs,
): Promise<{ action: MachineAction["action"] }> {
  const listed = await deps.listMachines();
  const stopped = listed.find((m) => m.instanceId === instanceId);
  if (!stopped) return { action: "none" };

  const queue = await deps.getQueueCounts();
  if (queue.visible + queue.inFlight === 0) return { action: "none" };

  const settings = await deps.getSettings();
  if (findBlocker(settings)) return { action: "none" };

  // The event is authoritative: the listing may still say "stopping"
  const machines = listed.map((m) =>
    m.instanceId === instanceId && m.state === "stopping" ? { ...m, state: "stopped" } : m,
  );
  const decision = decide(deps, settings, machines);
  if (decision.action === "none") return { action: "none" };

  // Restarts are keyed by event time, so a retried event counts once
  const restartAt = Number.isFinite(eventMs) ? eventMs : nowMs;
  const restarts = (stopped.tags[RESTARTS_TAG] ?? "")
    .split(",")
    .map(Number)
    .filter((at) => at > 0 && nowMs - at < RESTART_WINDOW_MS);
  if (!restarts.includes(restartAt)) {
    if (restarts.length >= RESTART_LIMIT) throw new Error("render machine restart limit reached");
    await deps.setTag(instanceId, RESTARTS_TAG, [...restarts, restartAt].join(","));
  }
  return applyMachineAction(deps, settings, decision);
}

// Send workflow calls and EC2 state-change events to their paths
export async function routeRenderMachineEvent(
  deps: RenderMachineDeps,
  event: RenderMachineEvent,
  nowMs: number,
): Promise<{ action: MachineAction["action"] }> {
  if (event.source === "workflow") return ensureRenderMachine(deps);
  return onMachineStopped(deps, event.detail["instance-id"], nowMs, Date.parse(event.time));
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

// Build RenderMachineDeps from AWS clients and stage configuration (shared with render.request)
export function loadRenderMachineDeps(input: {
  stage: Stage;
  queueUrl: string;
  launchTemplateId: string;
  launchTemplateVersion: string;
  ec2?: EC2Client;
  sqs?: SQSClient;
  ssm?: SSMClient;
}): RenderMachineDeps {
  const ec2 = input.ec2 ?? new EC2Client({});
  const sqs = input.sqs ?? new SQSClient({});
  const ssm = input.ssm ?? new SSMClient({});
  return {
    listMachines: () => findRenderMachines(ec2, { stage: input.stage }),
    getQueueCounts: () => getRenderQueueCounts(sqs, input.queueUrl),
    getSettings: async () => {
      const [amiId, maxInstances, rawInstanceType] = await Promise.all([
        readOptionalParam(ssm, `/vf/${input.stage}/render/ami-id`),
        readOptionalParam(ssm, `/vf/${input.stage}/render/max-instances`),
        readOptionalParam(ssm, `/vf/${input.stage}/render/instance-type`),
      ]);
      const instanceType = validateInstanceType(rawInstanceType);
      return {
        amiId: amiId ?? "unconfigured",
        maxInstances: parseNonNegativeInt(maxInstances, 1),
        ...(instanceType ? { instanceType } : {}),
      };
    },
    launchTemplateVersion: input.launchTemplateVersion,
    create: (req) =>
      createRenderMachine(ec2, {
        ...req,
        launchTemplateId: input.launchTemplateId,
        launchTemplateVersion: input.launchTemplateVersion,
        stage: input.stage,
        nowMs: Date.now(),
      }),
    start: (instanceId) => startRenderMachine(ec2, instanceId),
    terminate: (instanceId) => terminateRenderMachine(ec2, instanceId),
    setTag: (instanceId, key, value) => tagRenderMachine(ec2, instanceId, key, value),
  };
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
  cachedDeps = loadRenderMachineDeps({
    stage,
    queueUrl: config[EnvKey.RenderQueueUrl],
    launchTemplateId: config[EnvKey.LaunchTemplateId],
    launchTemplateVersion: config[EnvKey.LaunchTemplateVersion],
  });
  return cachedDeps;
}

// Invoked by the build workflow and by the EC2 "stopped" state-change event
export async function handler(event: RenderMachineEvent): Promise<{ action: MachineAction["action"] }> {
  const result = await routeRenderMachineEvent(getDefaultDeps(), event, Date.now());
  if (result.action !== "none") logger.info("Render machine updated", { action: result.action });
  return result;
}
