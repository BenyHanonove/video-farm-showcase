// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { EC2Client, TerminateInstancesCommand } from "@aws-sdk/client-ec2";
import { SQSClient } from "@aws-sdk/client-sqs";

// Shared config loader, JSON types, logger, and stage resolver
import { loadConfig, logger, requireStage, type JsonObject, type Stage } from "@vf/shared";

// Shared EC2/SQS fleet inspection helpers
import {
  getRenderQueueCounts,
  listRenderWorkerInstances,
  type RenderWorkerInstance,
} from "@vf/production/infrastructure/fleet/fleet.ops";

export const DEFAULT_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_ACTIVE_MAX_AGE_MS = 8 * 60 * 60 * 1000;
export const DEFAULT_IDLE_MAX_AGE_MS = 15 * 60 * 1000;

export interface FleetReaperDeps {
  listWorkerInstances(): Promise<RenderWorkerInstance[]>;
  getQueueCounts(): Promise<{ visible: number; inFlight: number }>;
  hasInFlightJob(): Promise<boolean>;
  terminateInstances(instanceIds: string[]): Promise<void>;
}

// Terminate tagged render-worker instances past maxAgeMs (or 8h with active job), or idle > 15m
export async function runFleetReaper(
  deps: FleetReaperDeps,
  nowMs: number,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
  idleMaxAgeMs: number = DEFAULT_IDLE_MAX_AGE_MS,
  stage?: Stage,
): Promise<{ terminated: string[] }> {
  const instances = await deps.listWorkerInstances();
  const tagged = instances.filter(
    (inst) =>
      inst.tags["vf:role"] === "render-worker" &&
      (stage === undefined || inst.tags["vf:stage"] === stage),
  );
  if (tagged.length === 0) return { terminated: [] };

  const queue = await deps.getQueueCounts();
  const queueEmpty = queue.visible === 0 && queue.inFlight === 0;
  const hasActiveJob = queueEmpty ? await deps.hasInFlightJob() : true;

  const toTerminate: string[] = [];
  for (const inst of tagged) {
    // Missing/NaN launch timestamp is treated as expired so broken workers are reaped
    const ageMs = Number.isFinite(inst.launchedAtMs) ? nowMs - inst.launchedAtMs : maxAgeMs + 1;
    const ageLimit = hasActiveJob ? Math.max(maxAgeMs, DEFAULT_ACTIVE_MAX_AGE_MS) : maxAgeMs;
    if (ageMs > ageLimit || (!Number.isFinite(inst.launchedAtMs) && ageMs > maxAgeMs)) {
      toTerminate.push(inst.instanceId);
    } else if (queueEmpty && !hasActiveJob && ageMs > idleMaxAgeMs) {
      toTerminate.push(inst.instanceId);
    }
  }

  if (toTerminate.length > 0) {
    await deps.terminateInstances(toTerminate);
  }
  return { terminated: toTerminate };
}

let cachedDeps: FleetReaperDeps | undefined;

function getDefaultDeps(): FleetReaperDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    RENDER_QUEUE_URL: { required: true },
    RENDER_JOB_TABLE_NAME: { required: true },
    STAGE: { required: true },
  });
  const stage: Stage = requireStage(config.STAGE);
  const ec2 = new EC2Client({});
  const sqs = new SQSClient({});
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  cachedDeps = {
    listWorkerInstances: () => listRenderWorkerInstances(ec2, { stage }),
    getQueueCounts: () => getRenderQueueCounts(sqs, config.RENDER_QUEUE_URL),
    hasInFlightJob: async () => {
      let lastKey: JsonObject | undefined;
      do {
        const res = await doc.send(
          new ScanCommand({
            TableName: config.RENDER_JOB_TABLE_NAME,
            FilterExpression: "#st = :running OR #st = :queued",
            ExpressionAttributeNames: { "#st": "status" },
            ExpressionAttributeValues: { ":running": "running", ":queued": "queued" },
            Limit: 50,
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          }),
        );
        if ((res.Items?.length ?? 0) > 0) return true;
        lastKey = res.LastEvaluatedKey as JsonObject | undefined;
      } while (lastKey);
      return false;
    },
    terminateInstances: async (instanceIds) => {
      await ec2.send(new TerminateInstancesCommand({ InstanceIds: instanceIds }));
    },
  };
  return cachedDeps;
}

// Scheduled Lambda handler invoked by EventBridge every 5 minutes
export async function handler(): Promise<{ terminated: string[] }> {
  const result = await runFleetReaper(
    getDefaultDeps(),
    Date.now(),
    DEFAULT_MAX_AGE_MS,
    DEFAULT_IDLE_MAX_AGE_MS,
    requireStage(process.env.STAGE),
  );
  if (result.terminated.length > 0) {
    logger.warn("Reaped EC2 render worker instances", {
      terminated: result.terminated,
      count: result.terminated.length,
    });
  }
  return result;
}
