// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// External AWS Cognito, DynamoDB, S3, and SSM SDK clients
import {
  AdminDeleteUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  BatchWriteItemCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ListTablesCommand,
  ScanCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared structured logger and env keys
import { EnvKey, logger } from "@vf/shared";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const DEV_TABLE_PREFIX = "VF-Dev-";
// The core bucket and those of the services that own one
const DEV_BUCKET_PREFIXES = ["vf-dev-assets-", "vf-dev-pitches-assets-", "vf-dev-videos-assets-", "vf-dev-render-assets-"];
const DEV_BUCKET_PARAMS = [
  "/vf/dev/assets/bucket",
  "/vf/dev/pitches/assets/bucket",
  "/vf/dev/videos/assets/bucket",
  "/vf/dev/render/assets/bucket",
];
// The published render worker that instances download at boot, and the owner's background music
const KEPT_PREFIXES = ["worker/", "music/"];
const BATCH_SIZE = 25;
const MAX_UNPROCESSED_ATTEMPTS = 10;
const ACCOUNT_ID_PATTERN = /^\d{12}$/;
const SSM_USER_POOL_ID_PARAM = "/vf/dev/cognito/user-pool-id";
const STALE_E2E_USER_AGE_MS = 60 * 60 * 1000;

// Email pattern created by ephemeral dev lifecycle tests
export const EPHEMERAL_E2E_EMAIL = /^e2e-[a-z]+-[0-9a-f]{8}@example\.com$/i;

// Guard helpers preventing accidental writes to live resources
export function isDevTableName(name: string): boolean {
  return name.startsWith(DEV_TABLE_PREFIX);
}

export function isDevBucketName(name: string, accountId: string): boolean {
  if (!ACCOUNT_ID_PATTERN.test(accountId)) return false;
  return DEV_BUCKET_PREFIXES.some((prefix) => name === `${prefix}${accountId}`);
}

export function isStaleEphemeralE2eUser(
  email: string | undefined,
  createdAt: Date | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!email || !createdAt) return false;
  if (!EPHEMERAL_E2E_EMAIL.test(email)) return false;
  return nowMs - createdAt.getTime() > STALE_E2E_USER_AGE_MS;
}

export function assertDevStage(stage: string): void {
  if (stage !== "dev") {
    throw new Error(`clean:dev refuses to run against stage "${stage}"; only "dev" is allowed.`);
  }
}

// Parse optional --stage flag, defaulting to dev
function parseStageArg(argv: string[]): string {
  const idx = argv.indexOf("--stage");
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1]!;
  return process.env[EnvKey.Stage] || "dev";
}

// Extract the 12-digit AWS account ID from an SSM parameter ARN
function extractAccountIdFromArn(arn: string | undefined): string | undefined {
  if (!arn) return undefined;
  const match = /^arn:aws:ssm:[^:]+:(\d{12}):parameter\//.exec(arn);
  return match?.[1];
}

// List all DynamoDB tables belonging to the dev stage
async function listDevTables(dynamo: DynamoDBClient): Promise<string[]> {
  const names: string[] = [];
  let start: string | undefined;
  do {
    const res = await dynamo.send(new ListTablesCommand({ ExclusiveStartTableName: start }));
    names.push(...(res.TableNames ?? []));
    start = res.LastEvaluatedTableName;
  } while (start);
  return names.filter(isDevTableName);
}

// Delete a batch of DynamoDB keys with bounded retries for unprocessed items
async function deleteKeyBatch(
  dynamo: DynamoDBClient,
  tableName: string,
  keys: Record<string, AttributeValue>[],
  retryDelayMs?: number,
): Promise<void> {
  let requests = { [tableName]: keys.map((Key) => ({ DeleteRequest: { Key } })) };
  for (let attempt = 0; attempt < MAX_UNPROCESSED_ATTEMPTS && requests[tableName]?.length; attempt += 1) {
    if (attempt > 0) {
      const delay = retryDelayMs ?? Math.min(2000, 100 * 2 ** attempt);
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    const res = await dynamo.send(new BatchWriteItemCommand({ RequestItems: requests }));
    requests = (res.UnprocessedItems as typeof requests | undefined) ?? {};
  }
  const remaining = requests[tableName]?.length ?? 0;
  if (remaining > 0) {
    throw new Error(
      `Failed to delete ${remaining} unprocessed item(s) from ${tableName} after ${MAX_UNPROCESSED_ATTEMPTS} attempts.`,
    );
  }
}

// Empty all items from a single dev DynamoDB table
export async function emptyDevTable(
  dynamo: DynamoDBClient,
  tableName: string,
  opts?: { retryDelayMs?: number },
): Promise<number> {
  if (!isDevTableName(tableName)) {
    throw new Error(`Refusing to clean non-dev table "${tableName}"`);
  }
  const { Table } = await dynamo.send(new DescribeTableCommand({ TableName: tableName }));
  if (!Table?.KeySchema) return 0;

  const keyNames = Table.KeySchema.map((k) => k.AttributeName!).filter(Boolean);
  const exprNames = Object.fromEntries(keyNames.map((k, i) => [`#k${i}`, k]));
  const projection = Object.keys(exprNames).join(", ");

  let deleted = 0;
  let startKey: Record<string, AttributeValue> | undefined;
  do {
    const res = await dynamo.send(
      new ScanCommand({
        TableName: tableName,
        ProjectionExpression: projection,
        ExpressionAttributeNames: exprNames,
        ExclusiveStartKey: startKey,
        Limit: BATCH_SIZE,
      }),
    );
    if (res.Items?.length) {
      await deleteKeyBatch(dynamo, tableName, res.Items, opts?.retryDelayMs);
      deleted += res.Items.length;
    }
    startKey = res.LastEvaluatedKey;
  } while (startKey);

  return deleted;
}

// Empty all objects from a single dev assets S3 bucket after exact account-scoped verification
export async function emptyDevBucket(
  s3: S3Client,
  bucketName: string,
  accountId: string,
): Promise<number> {
  if (!isDevBucketName(bucketName, accountId)) {
    throw new Error(`Refusing to clean non-dev bucket "${bucketName}" for account "${accountId}"`);
  }
  let deleted = 0;
  let token: string | undefined;
  do {
    const list = await s3.send(
      new ListObjectsV2Command({ Bucket: bucketName, ContinuationToken: token }),
    );
    const keys = (list.Contents ?? [])
      .map((o) => o.Key)
      .filter((k): k is string => k !== undefined && !KEPT_PREFIXES.some((prefix) => k.startsWith(prefix)));
    if (keys.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucketName,
          Delete: { Objects: keys.map((Key) => ({ Key })) },
        }),
      );
      deleted += keys.length;
    }
    token = list.NextContinuationToken;
  } while (token);
  return deleted;
}

// Read the deployed dev buckets and their account ID from SSM; a missing parameter means the service is not deployed
export async function resolveDevBuckets(ssm: SSMClient): Promise<Array<{ bucket: string; accountId: string }>> {
  const buckets: Array<{ bucket: string; accountId: string }> = [];
  for (const name of DEV_BUCKET_PARAMS) {
    try {
      const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name }));
      if (!Parameter?.Value) continue;
      const accountId = process.env[EnvKey.AwsAccountId] ?? extractAccountIdFromArn(Parameter.ARN);
      if (!accountId || !ACCOUNT_ID_PATTERN.test(accountId)) {
        throw new Error("Unable to verify AWS account ID for dev assets bucket cleanup.");
      }
      buckets.push({ bucket: Parameter.Value, accountId });
    } catch (err: unknown) {
      if (!(err instanceof Error && err.name === "ParameterNotFound")) throw err;
    }
  }
  return buckets;
}

// Delete stale ephemeral E2E Cognito users older than 1 hour from the dev pool
export async function cleanStaleEphemeralUsers(
  cognito: CognitoIdentityProviderClient,
  userPoolId: string,
  nowMs: number = Date.now(),
): Promise<number> {
  let deleted = 0;
  let paginationToken: string | undefined;
  do {
    const res = await cognito.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        PaginationToken: paginationToken,
      }),
    );
    for (const user of res.Users ?? []) {
      const email =
        user.Attributes?.find((a) => a.Name === "email")?.Value ?? user.Username;
      if (user.Username && isStaleEphemeralE2eUser(email, user.UserCreateDate, nowMs)) {
        await cognito.send(
          new AdminDeleteUserCommand({
            UserPoolId: userPoolId,
            Username: user.Username,
          }),
        );
        deleted += 1;
      }
    }
    paginationToken = res.PaginationToken;
  } while (paginationToken);
  return deleted;
}

// Empty all VF-Dev-* DynamoDB tables, the dev S3 buckets of core and the services, and stale E2E users
export async function cleanDev(stage: string): Promise<void> {
  assertDevStage(stage);
  const dynamo = new DynamoDBClient({ region: REGION });
  const s3 = new S3Client({ region: REGION });
  const ssm = new SSMClient({ region: REGION });
  const cognito = new CognitoIdentityProviderClient({ region: REGION });

  const tables = await listDevTables(dynamo);
  if (tables.length === 0) {
    process.stdout.write("No VF-Dev-* tables found to clean.\n");
  } else {
    for (const table of tables) {
      const count = await emptyDevTable(dynamo, table);
      process.stdout.write(`Cleaned ${count} items from ${table}\n`);
    }
  }

  for (const { bucket, accountId } of await resolveDevBuckets(ssm)) {
    const count = await emptyDevBucket(s3, bucket, accountId);
    process.stdout.write(`Cleaned ${count} objects from ${bucket}\n`);
  }

  try {
    const poolRes = await ssm.send(new GetParameterCommand({ Name: SSM_USER_POOL_ID_PARAM }));
    const userPoolId = poolRes.Parameter?.Value;
    if (userPoolId) {
      const count = await cleanStaleEphemeralUsers(cognito, userPoolId);
      process.stdout.write(`Cleaned ${count} stale ephemeral E2E users from ${userPoolId}\n`);
    }
  } catch (err: unknown) {
    if (!(err instanceof Error && err.name === "ParameterNotFound")) {
      throw err;
    }
  }
}

// CLI entry point
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("cleanDev.script")) {
  void (async () => {
    try {
      await cleanDev(parseStageArg(process.argv.slice(2)));
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
