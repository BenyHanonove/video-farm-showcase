// DB subject: typed DynamoDB read/write models and client types
import { DynamoReadModel } from "@vf/runtime/db/src/dynamoRead.db";
import { DynamoWriteModel } from "@vf/runtime/db/src/dynamoWrite.db";
import type {
  DynamoAttributeRecord,
  DynamoItemValue,
  DynamoReadClient,
  DynamoWriteClient,
} from "@vf/runtime/db/src/dynamo.types";

export { DynamoReadModel, DynamoWriteModel };
export type { DynamoAttributeRecord, DynamoItemValue, DynamoReadClient, DynamoWriteClient };
