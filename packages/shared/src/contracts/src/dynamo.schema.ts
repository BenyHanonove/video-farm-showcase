// External schema validation library
import type { z } from "zod";

// Internal DynamoDB table schema type
import type { DynamoTableSchema } from "@vf/shared/contracts/src/types/contracts.types";

// Identity helper preserving full generic inference for DynamoDB table schemas
export function defineDynamoTable<
  TRecordSchema extends z.ZodTypeAny,
  TKey extends Record<string, string>,
>(
  spec: DynamoTableSchema<TRecordSchema, TKey>,
): DynamoTableSchema<TRecordSchema, TKey> {
  return spec;
}
