// External schema validation library
import type { z } from "zod";

// Global secondary index metadata for a typed DynamoDB table schema
export interface GsiDefinition {
  readonly name: string;
  readonly hashKey: string;
  readonly rangeKey?: string;
}

// Declarative schema binding a DynamoDB table's keys, GSIs, and Zod record validator
export interface DynamoTableSchema<
  TRecordSchema extends z.ZodTypeAny,
  TKey extends Record<string, string>,
> {
  readonly logicalName: string;
  readonly hashKey: keyof TKey & string;
  readonly rangeKey?: keyof TKey & string;
  readonly gsis?: readonly GsiDefinition[];
  readonly ttlAttribute?: string;
  readonly recordSchema: TRecordSchema;
  readonly buildKey: (key: TKey) => Record<string, string>;
}

// Identity helper preserving full generic inference for DynamoDB table schemas
export function defineDynamoTable<
  TRecordSchema extends z.ZodTypeAny,
  TKey extends Record<string, string>,
>(
  spec: DynamoTableSchema<TRecordSchema, TKey>,
): DynamoTableSchema<TRecordSchema, TKey> {
  return spec;
}
