// External schema validation and DynamoDB write commands
import type { z } from "zod";
import {
  DeleteCommand,
  PutCommand,
  UpdateCommand,
  type UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";

// Shared layer contract and typed DynamoDB table schema
import { err, ok, type LayerResponse } from "@vf/shared/contracts/index";
import type { DynamoTableSchema } from "@vf/shared/contracts/index";

// Internal DynamoDB types and validation helpers
import type { DynamoWriteClient } from "@vf/runtime/db/src/types/dynamo.types";
import {
  isConditionalCheckFailed,
  toDynamoItem,
  validateRecord,
} from "@vf/runtime/db/src/dynamo.validation";

// Typed CQRS write model enforcing recordSchema validation before writes and on returned attributes
export class DynamoWriteModel<
  TRecordSchema extends z.ZodTypeAny,
  TKey extends Record<string, string>,
> {
  constructor(
    private readonly client: DynamoWriteClient,
    private readonly tableName: string,
    private readonly schema: DynamoTableSchema<TRecordSchema, TKey>,
  ) {}

  async put(
    item: z.input<TRecordSchema>,
    opts?: {
      conditionExpression?: string;
      expressionAttributeNames?: Record<string, string>;
      expressionAttributeValues?: Record<string, string | number | boolean>;
    },
  ): Promise<LayerResponse<z.output<TRecordSchema>>> {
    const validated = validateRecord(
      this.schema.recordSchema,
      item,
      `${this.schema.logicalName}.put`,
      "Validation",
    );
    if (!validated.ok) {
      return validated;
    }

    const dynamoItem = toDynamoItem(validated.data);
    if (dynamoItem === null) {
      return err("Validation", `${this.schema.logicalName}.put: record must be an object`);
    }

    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: dynamoItem,
          ...(opts?.conditionExpression !== undefined
            ? { ConditionExpression: opts.conditionExpression }
            : {}),
          ...(opts?.expressionAttributeNames !== undefined
            ? { ExpressionAttributeNames: opts.expressionAttributeNames }
            : {}),
          ...(opts?.expressionAttributeValues !== undefined
            ? { ExpressionAttributeValues: opts.expressionAttributeValues }
            : {}),
        }),
      );
      return ok(validated.data);
    } catch (cause) {
      if (cause instanceof Error && isConditionalCheckFailed(cause)) {
        return err("Conflict", `${this.schema.logicalName}.put: conditional check failed`);
      }
      throw cause;
    }
  }

  async update(
    key: TKey,
    params: Omit<UpdateCommandInput, "TableName" | "Key">,
  ): Promise<LayerResponse<z.output<TRecordSchema> | null>> {
    try {
      const res = await this.client.send(
        new UpdateCommand({
          ...params,
          TableName: this.tableName,
          Key: this.schema.buildKey(key),
        }),
      );

      if (params.ReturnValues === "ALL_NEW" && res.Attributes !== undefined) {
        return validateRecord(
          this.schema.recordSchema,
          res.Attributes,
          `${this.schema.logicalName}.update`,
          "Upstream",
        );
      }

      return ok(null);
    } catch (cause) {
      if (cause instanceof Error && isConditionalCheckFailed(cause)) {
        return err("Conflict", `${this.schema.logicalName}.update: conditional check failed`);
      }
      throw cause;
    }
  }

  async delete(
    key: TKey,
    opts?: { conditionExpression?: string },
  ): Promise<LayerResponse<void>> {
    try {
      await this.client.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: this.schema.buildKey(key),
          ...(opts?.conditionExpression !== undefined
            ? { ConditionExpression: opts.conditionExpression }
            : {}),
        }),
      );
      return ok(undefined);
    } catch (cause) {
      if (cause instanceof Error && isConditionalCheckFailed(cause)) {
        return err("Conflict", `${this.schema.logicalName}.delete: conditional check failed`);
      }
      throw cause;
    }
  }
}
