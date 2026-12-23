// Contracts subject: DTO schemas, validation helpers, table schemas, and layer contracts
import { parseInputDto, validateOutputDto, zodIssuesToJson } from "@vf/shared/contracts/src/base.dto";
import {
  LastEditorSchema,
  StageSchema,
  TimestampSchema,
  UlidSchema,
  VisualsSchema,
  type Visuals,
} from "@vf/shared/contracts/src/consts/base.consts";
import { defineDynamoTable } from "@vf/shared/contracts/src/dynamo.schema";
import { err, ok } from "@vf/shared/contracts/src/layer.contract";
import { dispatchAsyncJob, publishEvent } from "@vf/shared/contracts/src/layerEvents.utils";
import type {
  DomainErrorType,
  DynamoTableSchema,
  GsiDefinition,
  Invoker,
  LayerClient,
  LayerError,
  LayerPayload,
  LayerRegistry,
  LayerRequest,
  LayerResponse,
  LayerTarget,
  OpHandler,
  RequestContext,
  Stage,
} from "@vf/shared/contracts/src/types/contracts.types";

export {
  defineDynamoTable,
  dispatchAsyncJob,
  err,
  LastEditorSchema,
  ok,
  parseInputDto,
  publishEvent,
  StageSchema,
  TimestampSchema,
  UlidSchema,
  validateOutputDto,
  VisualsSchema,
  zodIssuesToJson,
};
export type {
  DomainErrorType,
  DynamoTableSchema,
  GsiDefinition,
  Invoker,
  LayerClient,
  LayerError,
  LayerPayload,
  LayerRegistry,
  LayerRequest,
  LayerResponse,
  LayerTarget,
  OpHandler,
  RequestContext,
  Stage,
  Visuals,
};
