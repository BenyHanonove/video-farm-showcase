// Contracts subject: DTO validation schemas, DynamoDB table schemas, and layer contracts
import {
  LastEditorSchema,
  parseInputDto,
  StageSchema,
  TimestampSchema,
  UlidSchema,
  validateOutputDto,
  zodIssuesToJson,
} from "@vf/shared/contracts/src/base.dto";
import {
  defineDynamoTable,
  type DynamoTableSchema,
  type GsiDefinition,
} from "@vf/shared/contracts/src/dynamo.schema";
import {
  err,
  ok,
  type DomainErrorType,
  type Invoker,
  type LayerClient,
  type LayerError,
  type LayerRequest,
  type LayerResponse,
  type LayerTarget,
  type RequestContext,
  type Stage,
} from "@vf/shared/contracts/src/layer.contract";

export {
  defineDynamoTable,
  err,
  LastEditorSchema,
  ok,
  parseInputDto,
  StageSchema,
  TimestampSchema,
  UlidSchema,
  validateOutputDto,
  zodIssuesToJson,
};
export type {
  DomainErrorType,
  DynamoTableSchema,
  GsiDefinition,
  Invoker,
  LayerClient,
  LayerError,
  LayerRequest,
  LayerResponse,
  LayerTarget,
  RequestContext,
  Stage,
};
