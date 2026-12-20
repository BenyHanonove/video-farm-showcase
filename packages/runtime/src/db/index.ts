// DB subject: typed DynamoDB read/write models and client types
import { DynamoReadModel } from "@vf/runtime/db/src/dynamo.read";
import { DynamoWriteModel } from "@vf/runtime/db/src/dynamo.write";
import type {
  DynamoAttributeRecord,
  DynamoItemValue,
  DynamoReadClient,
  DynamoWriteClient,
} from "@vf/runtime/db/src/types/dynamo.types";

export { DynamoReadModel, DynamoWriteModel };
export type { DynamoAttributeRecord, DynamoItemValue, DynamoReadClient, DynamoWriteClient };
