// External schema validation and DynamoDB DocumentClient commands
import type { z } from "zod";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  type QueryCommandInput,
  type TransactWriteCommand,
  UpdateCommand,
  type UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";

// Shared layer contract, DTO helpers, JSON types, and typed DynamoDB table schema
import { zodIssuesToJson } from "@vf/shared/base.dto";
import type { JsonValue } from "@vf/shared/json.types";
import { err, ok, type LayerResponse } from "@vf/shared/layer.contract";
import type { DynamoTableSchema } from "@vf/shared/dynamo.schema";

type DynamoAttributeRecord = Record<string, object | string | number | boolean | null>;

// Strict CQRS read client: only accepts read commands
export interface DynamoReadClient {
  send(command: GetCommand | QueryCommand): Promise<{
    Item?: DynamoAttributeRecord;
    Items?: Array<DynamoAttributeRecord>;
    LastEvaluatedKey?: Record<string, string | number>;
  }>;
}

// Strict CQRS write client: only accepts write commands
export interface DynamoWriteClient {
  send(command: PutCommand | UpdateCommand | DeleteCommand | TransactWriteCommand): Promise<{
    Attributes?: DynamoAttributeRecord;
  }>;
}

function formatZodIssues(issues: ReadonlyArray<z.core.$ZodIssue>): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

function isConditionalCheckFailed(cause: Error | { name?: string } | undefined): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    cause.name === "ConditionalCheckFailedException"
  );
}

type DynamoItemValue = JsonValue | object | undefined;

function toDynamoItem<T>(value: T): Record<string, DynamoItemValue> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const out: Record<string, DynamoItemValue> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = v;
  }
  return out;
}

function validateRecord<TRecordSchema extends z.ZodTypeAny>(
  schema: TRecordSchema,
  raw: z.input<TRecordSchema> | DynamoAttributeRecord | JsonValue,
  label: string,
  errorType: "Upstream" | "Validation",
): LayerResponse<z.output<TRecordSchema>> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    return err(errorType, `${label}: ${formatZodIssues(result.error.issues)}`, {
      issues: zodIssuesToJson(result.error.issues),
    });
  }
  return ok(result.data);
}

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

  async get(key: TKey): Promise<LayerResponse<z.output<TRecordSchema> | null>> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: this.schema.buildKey(key),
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
