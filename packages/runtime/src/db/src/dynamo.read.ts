// External schema validation and DynamoDB read commands
import type { z } from "zod";
import { GetCommand, QueryCommand, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";

// Shared layer contract and typed DynamoDB table schema
import { ok, type LayerResponse } from "@vf/shared/contracts/index";
import type { DynamoTableSchema } from "@vf/shared/contracts/index";

// Internal DynamoDB types and validation helpers
import type { DynamoReadClient } from "@vf/runtime/db/src/types/dynamo.types";
import { validateRecord } from "@vf/runtime/db/src/dynamo.validation";

// Typed CQRS read model enforcing recordSchema validation on every read
export class DynamoReadModel<
  TRecordSchema extends z.ZodTypeAny,
  TKey extends Record<string, string>,
> {
  constructor(
    private readonly client: DynamoReadClient,
    private readonly tableName: string,
    private readonly schema: DynamoTableSchema<TRecordSchema, TKey>,
  ) {}

  async get(key: TKey, opts?: { consistent?: boolean }): Promise<LayerResponse<z.output<TRecordSchema> | null>> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: this.schema.buildKey(key),
        ...(opts?.consistent ? { ConsistentRead: true } : {}),
      }),
    );

    if (res.Item === undefined) {
      return ok(null);
    }

    return validateRecord(
      this.schema.recordSchema,
      res.Item,
      `${this.schema.logicalName}.get`,
      "Upstream",
    );
  }

  async query(
    params: Omit<QueryCommandInput, "TableName">,
  ): Promise<
    LayerResponse<{
      items: Array<z.output<TRecordSchema>>;
      lastEvaluatedKey?: Record<string, string | number>;
    }>
  > {
    const res = await this.client.send(
      new QueryCommand({
        ...params,
        TableName: this.tableName,
      }),
    );

    const rawItems = res.Items ?? [];
    const items: Array<z.output<TRecordSchema>> = [];
    for (let i = 0; i < rawItems.length; i += 1) {
      const rawItem = rawItems[i];
      if (rawItem === undefined) continue;
      const validated = validateRecord(
        this.schema.recordSchema,
        rawItem,
        `${this.schema.logicalName}.query[${i}]`,
        "Upstream",
      );
      if (!validated.ok) {
        return validated;
      }
      items.push(validated.data);
    }

    return ok(
      res.LastEvaluatedKey !== undefined
        ? { items, lastEvaluatedKey: res.LastEvaluatedKey }
        : { items },
    );
  }
}
