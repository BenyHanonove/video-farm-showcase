// Deterministic EC2 ClientToken hashing
import { createHash } from "node:crypto";

// External AWS DynamoDB, SQS, and EC2 clients
import { ScanCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  CreateTagsCommand,
  DescribeInstancesCommand,
  RunInstancesCommand,
  StartInstancesCommand,
  TerminateInstancesCommand,
  type EC2Client,
  type Filter,
  type Instance,
} from "@aws-sdk/client-ec2";
import { GetQueueAttributesCommand, type SQSClient } from "@aws-sdk/client-sqs";

// Shared JSON types, stage type, and response helpers
import { ok, type JsonObject, type LayerResponse, type Stage } from "@vf/shared";

// Instance types permitted for render workers (mirrored in the render machine IAM conditions)
export const ALLOWED_INSTANCE_TYPES = ["c7g.xlarge", "c7g.2xlarge"] as const;
export type AllowedInstanceType = (typeof ALLOWED_INSTANCE_TYPES)[number];

// Collect every instance matching the filters across result pages
async function describeAllInstances(ec2: Pick<EC2Client, "send">, filters: Filter[]): Promise<Instance[]> {
  const instances: Instance[] = [];
  let nextToken: string | undefined;
  do {
    const res = await ec2.send(
      new DescribeInstancesCommand({
        Filters: filters,
        ...(nextToken ? { NextToken: nextToken } : {}),
      }),
    );
    for (const reservation of res.Reservations ?? []) {
      instances.push(...(reservation.Instances ?? []));
    }
    nextToken = res.NextToken;
  } while (nextToken);
  return instances;
}

function toTagRecord(instance: Instance): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const t of instance.Tags ?? []) {
    if (t.Key && t.Value !== undefined) tags[t.Key] = t.Value;
  }
  return tags;
}

// The single stop/start render machine as EC2 reports it
export interface RenderMachine {
  instanceId: string;
  state: string;
  tags: Record<string, string>;
}

export type MachineAction =
  | { action: "create"; previousId?: string }
  | { action: "start"; instanceId: string }
  | { action: "replace"; instanceId: string }
  | { action: "none" };

// States in which the machine is already up or cannot be started yet
const BUSY_MACHINE_STATES = new Set(["pending", "running", "stopping"]);
const GONE_MACHINE_STATES = new Set(["terminated", "shutting-down"]);

// Window in which repeated create calls reuse the same ClientToken
const CREATE_TOKEN_WINDOW_MS = 600_000;

// Find this stage's render machines in every state
export async function findRenderMachines(
  ec2: Pick<EC2Client, "send">,
  opts: { stage: Stage },
): Promise<RenderMachine[]> {
  const found = await describeAllInstances(ec2, [
    { Name: "tag:vf:role", Values: ["render-worker"] },
    { Name: "tag:vf:stage", Values: [opts.stage] },
  ]);
  return found.flatMap((inst) =>
    inst.InstanceId
      ? [{ instanceId: inst.InstanceId, state: inst.State?.Name ?? "", tags: toTagRecord(inst) }]
      : [],
  );
}

// Pure decision: leave, start, replace or create the render machine
export function decideMachineAction(input: {
  machines: RenderMachine[];
  amiId: string;
  launchTemplateVersion: string;
}): MachineAction {
  if (input.machines.some((m) => BUSY_MACHINE_STATES.has(m.state))) return { action: "none" };

  const stopped = input.machines.filter((m) => m.state === "stopped");
  const current = stopped.find(
    (m) => m.tags["vf:ami"] === input.amiId && m.tags["vf:ltVersion"] === input.launchTemplateVersion,
  );
  if (current) return { action: "start", instanceId: current.instanceId };
  if (stopped[0]) return { action: "replace", instanceId: stopped[0].instanceId };

  // All gone ids, order-independent, so a later create never repeats an earlier ClientToken
  const previousId = input.machines
    .filter((m) => GONE_MACHINE_STATES.has(m.state))
    .map((m) => m.instanceId)
    .sort()
    .join(",");
  return { action: "create", ...(previousId ? { previousId } : {}) };
}

// Launch the on-demand render machine; shutdown from inside stops it instead of terminating
export async function createRenderMachine(
  ec2: Pick<EC2Client, "send">,
  input: {
    launchTemplateId: string;
    launchTemplateVersion: string;
    amiId: string;
    stage: Stage;
    instanceType?: AllowedInstanceType;
    previousId?: string;
    nowMs: number;
  },
): Promise<{ instanceId: string }> {
  const tokenSource = [
    input.stage,
    input.amiId,
    input.launchTemplateId,
    input.launchTemplateVersion,
    input.instanceType ?? "",
    input.previousId ?? "",
    Math.floor(input.nowMs / CREATE_TOKEN_WINDOW_MS),
  ].join("|");

  const res = await ec2.send(
    new RunInstancesCommand({
      LaunchTemplate: { LaunchTemplateId: input.launchTemplateId, Version: input.launchTemplateVersion },
      ImageId: input.amiId,
      ...(input.instanceType ? { InstanceType: input.instanceType } : {}),
      MinCount: 1,
      MaxCount: 1,
      ClientToken: createHash("sha256").update(tokenSource).digest("hex"),
      InstanceInitiatedShutdownBehavior: "stop",
      TagSpecifications: [
        {
          ResourceType: "instance",
          Tags: [
            { Key: "vf:role", Value: "render-worker" },
            { Key: "vf:stage", Value: input.stage },
            { Key: "vf:ami", Value: input.amiId },
            { Key: "vf:ltVersion", Value: input.launchTemplateVersion },
          ],
        },
      ],
    }),
  );
  const instance = res.Instances?.[0];
  const instanceId = instance?.InstanceId;
  if (!instanceId) throw new Error("EC2 RunInstances did not return an instanceId");
  // A reused ClientToken replays the original instance, even after it died
  if (GONE_MACHINE_STATES.has(instance.State?.Name ?? "")) {
    throw new Error(`EC2 RunInstances returned a dead instance: ${instanceId}`);
  }
  return { instanceId };
}

// Boot the stopped render machine
export async function startRenderMachine(ec2: Pick<EC2Client, "send">, instanceId: string): Promise<void> {
  await ec2.send(new StartInstancesCommand({ InstanceIds: [instanceId] }));
}

// Remove a machine that is outdated and about to be replaced
export async function terminateRenderMachine(ec2: Pick<EC2Client, "send">, instanceId: string): Promise<void> {
  await ec2.send(new TerminateInstancesCommand({ InstanceIds: [instanceId] }));
}

// Set one tag on the render machine
export async function tagRenderMachine(
  ec2: Pick<EC2Client, "send">,
  instanceId: string,
  key: string,
  value: string,
): Promise<void> {
  await ec2.send(new CreateTagsCommand({ Resources: [instanceId], Tags: [{ Key: key, Value: value }] }));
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
