// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, UlidSchema } from "@vf/shared";

// Leftover: the old style table stays in channels' infra until the styles service is its only reader
export const ArtStyleTableSchema = defineDynamoTable({
  logicalName: "ArtStyle",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: z.object({ owner: z.string().min(1), id: UlidSchema }),
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});
