// External AWS DynamoDB, SQS, and EC2 clients
import { GetCommand, PutCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { RunInstancesCommand, type EC2Client } from "@aws-sdk/client-ec2";
import { GetQueueAttributesCommand, SendMessageCommand, type SQSClient } from "@aws-sdk/client-sqs";

// Shared ID generator and response helpers
import { newId, ok, type LayerResponse } from "@vf/shared";

export type FleetScalingAction = "schedule_start" | "scale_up" | "noop";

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
    const isCapacity =
      error instanceof Error &&
      (error.name === "InsufficientInstanceCapacity" || error.name === "SpotMaxPriceTooLow");
    if (!isCapacity) throw error;
    return launchFn(false);
  }
}

// Write RenderJob(queued) and send job message to SQS
export async function enqueueRenderJob(
  doc: DynamoDBDocumentClient,
  sqs: SQSClient,
  renderJobTable: string,
  queueUrl: string,
  input: { channelId: string; videoId: string; manifestKey: string; taskToken: string },
): Promise<LayerResponse<{ jobId: string }>> {
  const jobId = newId();
  await doc.send(
    new PutCommand({
      TableName: renderJobTable,
      Item: {
        id: jobId,
        videoId: input.videoId,
        channelId: input.channelId,
        status: "queued",
        attempts: 0,
        manifestKey: input.manifestKey,
        outputKey: `videos/${input.channelId}/${input.videoId}/render/final.mp4`,
        taskToken: input.taskToken,
        enqueuedAt: Date.now(),
      },
    }),
  );
  await sqs.send(
    new SendMessageCommand({
      QueueUrl: queueUrl,
      DelaySeconds: 0,
      MessageBody: JSON.stringify({
        jobId,
        manifestKey: input.manifestKey,
        taskToken: input.taskToken,
      }),
    }),
  );
  return ok({ jobId });
}

// Launch one EC2 render worker from the configured launch template
export async function launchRenderWorker(
  ec2: EC2Client,
  launchTemplateId: string,
  useSpot: boolean,
): Promise<string> {
  return launchWithSpotFallback(useSpot, async (spot) => {
    const res = await ec2.send(
      new RunInstancesCommand({
        LaunchTemplate: { LaunchTemplateId: launchTemplateId },
        MinCount: 1,
        MaxCount: 1,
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
}

// Read live queue depth and FLEET lock status for GET /render/fleet
export async function getFleetStatus(
  doc: DynamoDBDocumentClient,
  sqs: SQSClient,
  renderJobTable: string,
  queueUrl: string,
): Promise<LayerResponse<{ queueDepth: number; runningInstanceIds: string[]; lastStartAt: number | null; desiredMax: number }>> {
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

  const fleet = await doc.send(new GetCommand({ TableName: renderJobTable, Key: { id: "FLEET" } }));
  const item = (fleet.Item ?? {}) as {
    runningInstanceIds?: string[];
    lastStartAt?: number;
    desiredMax?: number;
  };

  return ok({
    queueDepth: visible + inFlight,
    runningInstanceIds: item.runningInstanceIds ?? [],
    lastStartAt: item.lastStartAt ?? null,
    desiredMax: item.desiredMax ?? 1,
  });
}
