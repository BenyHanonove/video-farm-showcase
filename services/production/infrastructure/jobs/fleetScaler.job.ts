// External AWS SDK clients
import { CloudWatchClient, GetMetricStatisticsCommand, PutMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { EC2Client } from "@aws-sdk/client-ec2";
import { SQSClient } from "@aws-sdk/client-sqs";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared config loader, typed errors, logger, and stage resolver
import { ConfigError, EnvKey, loadConfig, logger, requireStage, type Stage } from "@vf/shared";

// Shared EC2/SQS fleet helpers and pure scaling decision
import {
  ALLOWED_INSTANCE_TYPES,
  decideFleetAction,
  getRenderQueueCounts,
  launchRenderWorker,
  listRenderWorkerInstances,
  type AllowedInstanceType,
  type FleetScalingAction,
  type RenderWorkerInstance,
} from "@vf/production/infrastructure/fleet/fleet.ops";

export const DEFAULT_MAX_RENDER_INSTANCES = 2;
export const MAX_LAUNCHES_PER_15_MIN = 4;

// Validate SSM instance type against ALLOWED_INSTANCE_TYPES
export function validateInstanceType(raw: string | undefined): AllowedInstanceType | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return ALLOWED_INSTANCE_TYPES.find((t) => t === trimmed);
}

export interface FleetScalerDeps {
  getQueueCounts(): Promise<{ visible: number; inFlight: number }>;
  listWorkerInstances(): Promise<RenderWorkerInstance[]>;
  getMaxWorkers(): Promise<number>;
  getMaxRenderInstances(): Promise<number>;
  getRecentLaunches?(): Promise<number>;
  getInstanceType?(): Promise<string | undefined>;
  launchWorker(input: { jobId: string; instanceType?: AllowedInstanceType }): Promise<{ instanceId: string }>;
  emitMetric?(count: number): Promise<void>;
  emitLaunched?(): Promise<void>;
}

// Parse a non-negative integer SSM setting; return fallback when unset, 0 (fail-safe) when malformed
export function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== raw.trim()) {
    return 0;
  }
  return parsed;
}

// Evaluate live SQS queue depth against live EC2 worker instances and launch at most one worker
export async function runFleetScaler(
  deps: FleetScalerDeps,
  nowMs: number,
): Promise<{ action: FleetScalingAction; launched: number }> {
  const [queue, instances] = await Promise.all([
    deps.getQueueCounts(),
    deps.listWorkerInstances(),
  ]);
  const runningCount = instances.filter((i) => i.tags["vf:role"] === "render-worker").length;
  if (deps.emitMetric) {
    try {
      await deps.emitMetric(runningCount);
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "fleetScalerEmitMetric", runningCount });
    }
  }

  // Only launch when visible messages are actually waiting (ignore in-flight messages)
  if (queue.visible <= 0) {
    return { action: "noop", launched: 0 };
  }
  const queueDepth = queue.visible;

  const [maxWorkers, maxRenderInstances] = await Promise.all([
    deps.getMaxWorkers(),
    deps.getMaxRenderInstances(),
  ]);

  const effectiveMax = Math.max(0, Math.min(maxWorkers, maxRenderInstances));
  if (effectiveMax === 0 || runningCount >= effectiveMax) {
    return { action: "noop", launched: 0 };
  }

  const action = decideFleetAction({
    runningCount,
    startScheduled: false,
    queueDepth,
    maxWorkers: effectiveMax,
  });

  if (action === "noop") {
    return { action: "noop", launched: 0 };
  }

  if (deps.getRecentLaunches) {
    const recent = await deps.getRecentLaunches();
    if (recent >= MAX_LAUNCHES_PER_15_MIN) {
      logger.warn("launch circuit open", { recentLaunches: recent, cap: MAX_LAUNCHES_PER_15_MIN });
      return { action: "noop", launched: 0 };
    }
  }

  const rawInstanceType = deps.getInstanceType ? await deps.getInstanceType() : undefined;
  const instanceType = validateInstanceType(rawInstanceType);
  const jobId = `scale-${Math.floor(nowMs / 60_000)}-${runningCount}`;
  await deps.launchWorker({ jobId, ...(instanceType ? { instanceType } : {}) });
  if (deps.emitLaunched) {
    try {
      await deps.emitLaunched();
    } catch (err) {
      logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "fleetScalerEmitLaunched" });
    }
  }
  return { action, launched: 1 };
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

let cachedDeps: FleetScalerDeps | undefined;

function getDefaultDeps(): FleetScalerDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    RENDER_QUEUE_URL: { required: true },
    [EnvKey.LaunchTemplateId]: { required: true },
    STAGE: { required: true },
    [EnvKey.MaxRenderInstances]: { required: false, default: String(DEFAULT_MAX_RENDER_INSTANCES) },
  });
  const stage: Stage = requireStage(config.STAGE);
  const envCap = parseNonNegativeInt(config[EnvKey.MaxRenderInstances], DEFAULT_MAX_RENDER_INSTANCES);
  const cloudwatch = new CloudWatchClient({});
  const ec2 = new EC2Client({});
  const sqs = new SQSClient({});
  const ssm = new SSMClient({});

  cachedDeps = {
    getQueueCounts: () => getRenderQueueCounts(sqs, config.RENDER_QUEUE_URL),
    listWorkerInstances: () => listRenderWorkerInstances(ec2, { stage }),
    emitMetric: async (count: number) => {
      await cloudwatch.send(
        new PutMetricDataCommand({
          Namespace: "VideoFarm/Render",
          MetricData: [
            {
              MetricName: "RunningRenderInstances",
              Value: count,
              Unit: "Count",
              Dimensions: [{ Name: "Stage", Value: stage }],
            },
          ],
        }),
      );
    },
    getMaxWorkers: async () =>
      parseNonNegativeInt(await readOptionalParam(ssm, `/vf/${stage}/render/max-workers`), 1),
    getMaxRenderInstances: async () => {
      const raw = await readOptionalParam(ssm, `/vf/${stage}/render/max-instances`);
      const ssmCap = parseNonNegativeInt(raw, envCap);
      return Math.min(envCap, ssmCap);
    },
    getRecentLaunches: async () => {
      const end = new Date();
      const start = new Date(end.getTime() - 15 * 60_000);
      const res = await cloudwatch.send(
        new GetMetricStatisticsCommand({
          Namespace: "VideoFarm/Render",
          MetricName: "WorkersLaunched",
          Dimensions: [{ Name: "Stage", Value: stage }],
          StartTime: start,
          EndTime: end,
          Period: 900,
          Statistics: ["Sum"],
        }),
      );
      return (res.Datapoints ?? []).reduce((acc, dp) => acc + (dp.Sum ?? 0), 0);
    },
    getInstanceType: () => readOptionalParam(ssm, `/vf/${stage}/render/instance-type`),
    emitLaunched: async () => {
      await cloudwatch.send(
        new PutMetricDataCommand({
          Namespace: "VideoFarm/Render",
          MetricData: [
            {
              MetricName: "WorkersLaunched",
              Value: 1,
              Unit: "Count",
              Dimensions: [{ Name: "Stage", Value: stage }],
            },
          ],
        }),
      );
    },
    launchWorker: async ({ jobId, instanceType }) => {
      const [renderAmiId, useSpotRaw] = await Promise.all([
        readOptionalParam(ssm, `/vf/${stage}/production/render-ami-id`),
        readOptionalParam(ssm, `/vf/${stage}/render/use-spot`),
      ]);
      const useSpot =
        useSpotRaw === undefined ? stage === "live" : useSpotRaw.trim().toLowerCase() === "true";
      return launchRenderWorker(
        {
          ec2,
          launchTemplateId: config[EnvKey.LaunchTemplateId],
          useSpot,
          renderAmiId: renderAmiId ?? "unconfigured",
          stage,
        },
        { jobId, ...(instanceType ? { instanceType } : {}) },
      );
    },
  };
  return cachedDeps;
}

// Scheduled Lambda handler invoked by EventBridge every minute
export async function handler(): Promise<{ action: FleetScalingAction; launched: number }> {
  try {
    const result = await runFleetScaler(getDefaultDeps(), Date.now());
    if (result.launched > 0) {
      logger.info("Scaled EC2 render fleet", { action: result.action, launched: result.launched });
    }
    return result;
  } catch (err) {
    if (err instanceof ConfigError) {
      logger.warn("Fleet scaler skipped launch due to configuration", {
        reason: err.message,
        keys: err.keys,
      });
      return { action: "noop", launched: 0 };
    }
    logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "fleetScaler" });
    throw err;
  }
}
