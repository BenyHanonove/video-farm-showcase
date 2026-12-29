// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SFNClient, SendTaskFailureCommand } from "@aws-sdk/client-sfn";

// Shared logger, JSON helpers, and config loader
import { loadConfig, logger, parseJsonValue, type JsonValue } from "@vf/shared";

export interface RenderQueueMessage {
  receiptHandle: string;
  jobId: string;
  manifestKey: string;
  taskToken: string;
}

export interface DlqSqsEvent {
  Records: Array<{
    body: string;
    receiptHandle: string;
    messageId?: string;
  }>;
}

export interface DlqHandlerDeps {
  markFailed(jobId: string, message: string, taskToken: string): Promise<void>;
  sendTaskFailure(taskToken: string, message: string, error: string): Promise<void>;
}

const DLQ_ERROR_CODE = "RenderDeadLettered";
const DLQ_FAILURE_MESSAGE = "Render job exhausted retries and moved to DLQ";
const TERMINAL_TASK_TOKEN_ERRORS = new Set([
  "TaskDoesNotExist",
  "TaskTimedOut",
  "InvalidToken",
]);

function isTerminalTaskTokenError(err: Error | JsonValue | object | undefined): boolean {
  if (typeof err !== "object" || err === null) return false;
  const name = "name" in err ? err.name : undefined;
  return typeof name === "string" && TERMINAL_TASK_TOKEN_ERRORS.has(name);
}

function parseDlqBody(
  body: string,
  receiptHandle: string,
): RenderQueueMessage | { invalid: true; reason: string } {
  let raw: JsonValue;
  try {
    raw = parseJsonValue(body);
  } catch {
    return { invalid: true, reason: "malformed JSON" };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { invalid: true, reason: "message body must be a JSON object" };
  }
  const obj = raw;
  for (const field of ["jobId", "manifestKey", "taskToken"] as const) {
    const val = obj[field];
    if (typeof val !== "string" || val.trim().length === 0) {
      return { invalid: true, reason: `missing or invalid ${field}` };
    }
  }
  return {
    receiptHandle,
    jobId: obj.jobId as string,
    manifestKey: obj.manifestKey as string,
    taskToken: obj.taskToken as string,
  };
}

// Mark a dead-lettered render job as failed and notify Step Functions with RenderDeadLettered
export async function handleDlqMessage(
  msg: RenderQueueMessage,
  deps: DlqHandlerDeps,
): Promise<void> {
  try {
    await deps.markFailed(msg.jobId, DLQ_FAILURE_MESSAGE, msg.taskToken);
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "name" in err &&
      err.name === "ConditionalCheckFailedException"
    ) {
      logger.warn("DLQ markFailed skipped (missing, already finalized, or requested again with a new token)", { jobId: msg.jobId });
    } else {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "dlq.markFailed" });
    }
  }

  try {
    await deps.sendTaskFailure(msg.taskToken, DLQ_FAILURE_MESSAGE, DLQ_ERROR_CODE);
  } catch (err) {
    if (isTerminalTaskTokenError(err as Error | JsonValue | object | undefined)) {
      logger.warn("DLQ sendTaskFailure returned terminal task token error; treating as ok", {
        jobId: msg.jobId,
        errorName: (err as Error).name,
      });
    } else {
      logger.error(err instanceof Error ? err : new Error(String(err)), { jobId: msg.jobId, stage: "dlq.sendTaskFailure" });
      throw err;
    }
  }
}

// Fail a job that is still open, unless a newer request replaced its token
export async function markDeadLettered(
  doc: Pick<DynamoDBDocumentClient, "send">,
  tableName: string,
  jobId: string,
  message: string,
  taskToken: string,
): Promise<void> {
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { id: jobId },
      ConditionExpression: "attribute_exists(id) AND #st IN (:queued, :running) AND taskToken = :token",
      UpdateExpression: "SET #st = :st, #err = :err, finishedAt = :now",
      ExpressionAttributeNames: { "#st": "status", "#err": "error" },
      ExpressionAttributeValues: {
        ":st": "failed",
        ":err": message,
        ":now": Date.now(),
        ":queued": "queued",
        ":running": "running",
        ":token": taskToken,
      },
    }),
  );
}

let cachedDeps: DlqHandlerDeps | undefined;

function getDefaultDeps(): DlqHandlerDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    AWS_REGION: { required: false, default: "eu-west-1" },
    RENDER_JOB_TABLE_NAME: { required: true },
  });
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.AWS_REGION }));
  const sfn = new SFNClient({ region: config.AWS_REGION });

  cachedDeps = {
    markFailed: (jobId, message, taskToken) => markDeadLettered(doc, config.RENDER_JOB_TABLE_NAME, jobId, message, taskToken),
    sendTaskFailure: async (taskToken, message, error) => {
      await sfn.send(new SendTaskFailureCommand({ taskToken, error, cause: message }));
    },
  };
  return cachedDeps;
}

// SQS Lambda handler consuming the render DLQ
export async function handler(event: DlqSqsEvent): Promise<void> {
  const deps = getDefaultDeps();
  for (const record of event.Records) {
    const parsed = parseDlqBody(record.body, record.receiptHandle);
    if ("invalid" in parsed) {
      logger.error(new Error(`Invalid DLQ render message: ${parsed.reason}`), {
        messageId: record.messageId,
        reason: parsed.reason,
      });
      continue;
    }
    await handleDlqMessage(parsed, deps);
  }
}
