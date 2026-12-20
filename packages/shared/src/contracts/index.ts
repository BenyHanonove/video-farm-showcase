// Contracts subject: DTO schemas, validation helpers, table schemas, and layer contracts
import { parseInputDto, validateOutputDto, zodIssuesToJson } from "@vf/shared/contracts/src/base.dto";
import {
  LastEditorSchema,
  StageSchema,
  TimestampSchema,
  UlidSchema,
} from "@vf/shared/contracts/src/consts/base.consts";
import { defineDynamoTable } from "@vf/shared/contracts/src/dynamo.schema";
import { err, ok } from "@vf/shared/contracts/src/layer.contract";
import type {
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
} from "@vf/shared/contracts/src/types/contracts.types";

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
