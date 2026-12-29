// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared env keys, stage resolver and JSON type
import { EnvKey, requireStage, type JsonObject } from "@vf/shared";

// Runtime layer handler wrapper and read client type
import { createLayerHandler, type DynamoReadClient } from "@vf/runtime";

// The one operation of this function
import { resolveAi, type AiResolveDeps } from "@vf/ai/infrastructure/model/resolve.ops";

// What other services may ask for: the model and prompt of a step
export function createAiInternalHandler(deps: AiResolveDeps) {
  return createLayerHandler({
    "ai.resolve": (payload, ctx) => resolveAi(deps, (payload ?? {}) as JsonObject, ctx),
  });
}

// Composition root for vf-[dev-]ai-internal
export const handler = createAiInternalHandler({
  client: DynamoDBDocumentClient.from(new DynamoDBClient({})) as object as DynamoReadClient,
  ssm: new SSMClient({}),
  tables: {
    selection: process.env[EnvKey.AiSelectionTableName] ?? "",
    catalog: process.env[EnvKey.AiCatalogTableName] ?? "",
    channelModel: process.env[EnvKey.AiChannelModelTableName] ?? "",
    prompt: process.env[EnvKey.AiPromptTableName] ?? "",
  },
  stage: requireStage(process.env[EnvKey.Stage]),
});
