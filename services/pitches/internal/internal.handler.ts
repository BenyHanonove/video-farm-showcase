// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared env keys, DTO validation and JSON type
import { EnvKey, parseInputDto, type JsonObject } from "@vf/shared";

// Runtime layer handler wrapper and read client type
import { createLayerHandler, type DynamoReadClient } from "@vf/runtime";

// The one read this function offers
import { GetPitchRequestSchema } from "@vf/pitches/domain/pitches.contract";
import { getPitchContract } from "@vf/pitches/infrastructure/pitch/read.repository";

// What other services may ask for: one of the caller's pitches
export function createPitchesInternalHandler(deps: { client: DynamoReadClient; s3: S3Client; table: string; bucket: string }) {
  return createLayerHandler({
    "pitch.get": async (payload, ctx) => {
      const request = parseInputDto(GetPitchRequestSchema, (payload ?? {}) as JsonObject, "GetPitchRequest");
      if (!request.ok) return request;
      return getPitchContract(deps.client, deps.s3, deps.table, deps.bucket, request.data, ctx);
    },
  });
}

// Composition root for vf-[dev-]pitches-internal
export const handler = createPitchesInternalHandler({
  client: DynamoDBDocumentClient.from(new DynamoDBClient({})) as object as DynamoReadClient,
  s3: new S3Client({}),
  table: process.env[EnvKey.PitchesPitchTableName] ?? "",
  bucket: process.env[EnvKey.AssetsBucket] ?? "",
});
