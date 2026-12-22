// External AWS DynamoDB, SQS, and EC2 clients
import { ScanCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { DescribeInstancesCommand, RunInstancesCommand, type EC2Client } from "@aws-sdk/client-ec2";
import { GetQueueAttributesCommand, type SQSClient } from "@aws-sdk/client-sqs";

// Shared typed errors, JSON types, logger, stage type, and response helpers
import { ConfigError, logger, ok, type JsonObject, type LayerResponse, type Stage } from "@vf/shared";

export type FleetScalingAction = "schedule_start" | "scale_up" | "noop";

// Instance types permitted for render workers (shared with scaler IAM conditions)
export const ALLOWED_INSTANCE_TYPES = ["c7g.xlarge", "c7g.2xlarge"] as const;
export type AllowedInstanceType = (typeof ALLOWED_INSTANCE_TYPES)[number];

// Real EC2 error codes indicating Spot capacity/price rejection eligible for on-demand fallback
export const SPOT_CAPACITY_ERROR_CODES = new Set([
  "InsufficientInstanceCapacity",
  "MaxSpotInstanceCountExceeded",
  "SpotMaxPriceTooLow",
  "Server.SpotInstanceCapacity",
  "AuthFailure.ServiceLinkedRole",
  "UnfulfillableCapacity",
]);

export interface LaunchRenderWorkerDeps {
  ec2: Pick<EC2Client, "send">;
  launchTemplateId: string;
  useSpot: boolean;
  renderAmiId: string;
  stage?: Stage;
  now?: () => Date;
}

function isSpotCapacityError(error: Error | object | null | undefined): boolean {
  if (!(error instanceof Error)) return false;
  if (SPOT_CAPACITY_ERROR_CODES.has(error.name)) return true;
  const code = "Code" in error ? error.Code : undefined;
  return typeof code === "string" && SPOT_CAPACITY_ERROR_CODES.has(code);
}

// Pure scaling decision matching 05-api-and-pipelines.md
export function decideFleetAction(input: {
  runningCount: number;
  startScheduled: boolean;
  queueDepth: number;
  maxWorkers: number;
}): FleetScalingAction {
  if (input.runningCount === 0) {
    return input.startScheduled ? "noop" : "schedule_start";
  }
  if (input.runningCount < input.maxWorkers && input.queueDepth / input.runningCount > 6) {
    return "scale_up";
  }
  return "noop";
}

// Try launching a Spot instance first; fall back once to on-demand on capacity error
export async function launchWithSpotFallback(
  useSpot: boolean,
  launchFn: (spot: boolean) => Promise<string>,
): Promise<string> {
  if (!useSpot) return launchFn(false);
  try {
    return await launchFn(true);
  } catch (error) {
    if (!isSpotCapacityError(error as Error | object | null | undefined)) throw error;
    const code = error instanceof Error ? error.name : "unknown";
    logger.warn("Spot launch unavailable; falling back to on-demand", { code });
    return launchFn(false);
  }
}

// Launch one EC2 render worker from the configured launch template with idempotent ClientToken and tags
export async function launchRenderWorker(
  deps: LaunchRenderWorkerDeps,
  input: { jobId: string; instanceType?: AllowedInstanceType },
): Promise<{ instanceId: string }> {
  const amiId = deps.renderAmiId.trim();
  if (!amiId || amiId === "unconfigured") {
    throw new ConfigError('Render worker AMI is not configured (render-ami-id is "unconfigured")', [
      "render-ami-id",
    ]);
  }
  const launchedAt = (deps.now ?? (() => new Date()))().toISOString();
  const baseToken = `render-${input.jobId}`;
  const tags = [
    { Key: "vf:role", Value: "render-worker" },
    { Key: "vf:launchedAt", Value: launchedAt },
    ...(deps.stage ? [{ Key: "vf:stage", Value: deps.stage }] : []),
  ];

  const instanceId = await launchWithSpotFallback(deps.useSpot, async (spot) => {
    const clientToken = deps.useSpot && !spot ? `${baseToken}-od` : baseToken;
    const res = await deps.ec2.send(
      new RunInstancesCommand({
        LaunchTemplate: { LaunchTemplateId: deps.launchTemplateId },
        ImageId: amiId,
        ...(input.instanceType ? { InstanceType: input.instanceType } : {}),
        MinCount: 1,
        MaxCount: 1,
        ClientToken: clientToken,
        InstanceInitiatedShutdownBehavior: "terminate",
        TagSpecifications: [
          {
            ResourceType: "instance",
            Tags: tags,
          },
        ],
        ...(spot
          ? {
              InstanceMarketOptions: {
                MarketType: "spot",
                SpotOptions: { SpotInstanceType: "one-time" },
              },
            }
          : {}),
      }),
    );
    const id = res.Instances?.[0]?.InstanceId;
    if (!id) throw new Error("EC2 RunInstances did not return an instanceId");
    return id;
  });

  return { instanceId };
}

export interface RenderWorkerInstance {
  instanceId: string;
  launchedAtMs: number;
  tags: Record<string, string>;
}

// List pending/running EC2 render workers filtered by vf:role=render-worker (and optional vf:stage)
export async function listRenderWorkerInstances(
  ec2: Pick<EC2Client, "send">,
  opts?: { stage?: Stage },
): Promise<RenderWorkerInstance[]> {
  const filters = [
    { Name: "tag:vf:role", Values: ["render-worker"] },
    { Name: "instance-state-name", Values: ["pending", "running"] },
    ...(opts?.stage ? [{ Name: "tag:vf:stage", Values: [opts.stage] }] : []),
  ];

  const instances: RenderWorkerInstance[] = [];
  let nextToken: string | undefined;
  do {
    const res = await ec2.send(
      new DescribeInstancesCommand({
        Filters: filters,
        ...(nextToken ? { NextToken: nextToken } : {}),
      }),
    );
    for (const reservation of res.Reservations ?? []) {
      for (const inst of reservation.Instances ?? []) {
        if (!inst.InstanceId) continue;
        const tags: Record<string, string> = {};
        for (const t of inst.Tags ?? []) {
          if (t.Key && t.Value !== undefined) tags[t.Key] = t.Value;
        }
        const tagTs = tags["vf:launchedAt"] ? Date.parse(tags["vf:launchedAt"]) : Number.NaN;
        const launchedAtMs = Number.isFinite(tagTs)
          ? tagTs
          : (inst.LaunchTime?.getTime() ?? Number.NaN);
        instances.push({
          instanceId: inst.InstanceId,
          launchedAtMs,
          tags,
        });
      }
    }
    nextToken = res.NextToken;
  } while (nextToken);

  return instances;
}

// Read live queue depth counts from SQS (visible + in-flight)
export async function getRenderQueueCounts(
  sqs: Pick<SQSClient, "send">,
  queueUrl: string,
): Promise<{ visible: number; inFlight: number }> {
  if (!queueUrl) return { visible: 0, inFlight: 0 };
  const attrs = await sqs.send(
    new GetQueueAttributesCommand({
      QueueUrl: queueUrl,
      AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
    }),
  );
  return {
    visible: Number(attrs.Attributes?.ApproximateNumberOfMessages ?? 0),
    inFlight: Number(attrs.Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0),
  };
}

// Read live queue depth and paged RenderJob counts for GET /render/fleet (no legacy FLEET row)
export async function getFleetStatus(
  doc: DynamoDBDocumentClient,
  sqs: SQSClient,
  renderJobTable: string,
  queueUrl: string,
): Promise<LayerResponse<{ queueDepth: number; running: number; jobs: { queued: number; running: number } }>> {
  const attrs = queueUrl
    ? await sqs.send(
        new GetQueueAttributesCommand({
          QueueUrl: queueUrl,
          AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
        }),
      )
    : undefined;
  const visible = Number(attrs?.Attributes?.ApproximateNumberOfMessages ?? 0);
  const inFlight = Number(attrs?.Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0);

  const countStatus = async (status: "queued" | "running"): Promise<number> => {
    let total = 0;
    let lastKey: JsonObject | undefined;
    do {
      const res = await doc.send(
        new ScanCommand({
          TableName: renderJobTable,
          FilterExpression: "#st = :st",
          ExpressionAttributeNames: { "#st": "status" },
          ExpressionAttributeValues: { ":st": status },
          Select: "COUNT",
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
        }),
      );
      total += res.Count ?? 0;
      lastKey = res.LastEvaluatedKey as JsonObject | undefined;
    } while (lastKey);
    return total;
  };

  const [queued, running] = await Promise.all([countStatus("queued"), countStatus("running")]);
  return ok({
    queueDepth: visible + inFlight,
    running,
    jobs: { queued, running },
  });
}
