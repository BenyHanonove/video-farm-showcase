// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { SQSClient } from "@aws-sdk/client-sqs";

// Shared env keys
import { EnvKey } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Render fleet status operation
import { getFleetStatus } from "@vf/render/infrastructure/fleet/fleet.ops";

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sqs = new SQSClient({});
const renderJobTable = process.env[EnvKey.RenderJobTableName] ?? "";
const renderQueueUrl = process.env[EnvKey.RenderQueueUrl] ?? "";

// Composition root for vf-[dev-]render-infrastructure
export const handler = createLayerHandler({
  "fleet.status": () => getFleetStatus(doc, sqs, renderJobTable, renderQueueUrl),
});
