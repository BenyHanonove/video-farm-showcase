// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared env keys, DTO validation and response helpers
import { EnvKey, ok, parseInputDto, type JsonObject } from "@vf/shared";

// Runtime layer handler wrapper and read client type
import { createLayerHandler, type DynamoReadClient } from "@vf/runtime";

// The contract projection and the one read this function offers
import { toArtStyleContract } from "@vf/styles/domain/artStyle/artStyle.rules";
import { GetStyleRequestSchema } from "@vf/styles/domain/artStyle/artStyle.schema";
import { getArtStyle } from "@vf/styles/infrastructure/artStyle/read.repository";

// What other services may ask for: one of the caller's styles
export function createStylesInternalHandler(deps: { client: DynamoReadClient; table: string }) {
  return createLayerHandler({
    "style.get": async (payload, ctx) => {
      const request = parseInputDto(GetStyleRequestSchema, (payload ?? {}) as JsonObject, "GetStyleRequest");
      if (!request.ok) return request;
      const style = await getArtStyle(deps.client, deps.table, request.data.id, ctx);
      return style.ok ? ok(toArtStyleContract(style.data)) : style;
    },
  });
}

// Composition root for vf-[dev-]styles-internal
export const handler = createStylesInternalHandler({
  client: DynamoDBDocumentClient.from(new DynamoDBClient({})) as object as DynamoReadClient,
  table: process.env[EnvKey.StylesStyleTableName] ?? "",
});
