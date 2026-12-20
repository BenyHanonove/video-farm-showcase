// External DynamoDB DocumentClient commands
import type {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

// Shared JSON types
import type { JsonValue } from "@vf/shared/json.types";

// Raw DynamoDB attribute map
export type DynamoAttributeRecord = Record<string, object | string | number | boolean | null>;

// Attribute value accepted by PutCommand Item
export type DynamoItemValue = JsonValue | object | undefined;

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
