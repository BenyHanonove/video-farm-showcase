// Contracts subject: DTO schemas, validation helpers, table schemas, layer and service contracts
import { DriveTokenContractSchema, OpenRouterKeyContractSchema } from "@vf/shared/contracts/src/account.contract";
import type { DriveTokenContract, OpenRouterKeyContract } from "@vf/shared/contracts/src/account.contract";
import { AiResolveContractSchema, AiResolveRequestSchema } from "@vf/shared/contracts/src/ai.contract";
import type { AiResolveContract, AiResolveRequest } from "@vf/shared/contracts/src/ai.contract";
import { ChannelContractSchema, ChannelCountContractSchema } from "@vf/shared/contracts/src/channels.contract";
import type { ChannelContract, ChannelCountContract } from "@vf/shared/contracts/src/channels.contract";
import { PitchContractSchema } from "@vf/shared/contracts/src/pitches.contract";
import type { PitchContract } from "@vf/shared/contracts/src/pitches.contract";
import { RenderRequestSchema } from "@vf/shared/contracts/src/render.contract";
import type { RenderRequest } from "@vf/shared/contracts/src/render.contract";
import { ArtStyleContractSchema } from "@vf/shared/contracts/src/styles.contract";
import type { ArtStyleContract } from "@vf/shared/contracts/src/styles.contract";
import { RenderInputsContractSchema, RenderOutputContractSchema } from "@vf/shared/contracts/src/videos.contract";
import type { RenderInputsContract, RenderOutputContract } from "@vf/shared/contracts/src/videos.contract";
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
  DriveTokenContractSchema,
  OpenRouterKeyContractSchema,
  AiResolveContractSchema,
  AiResolveRequestSchema,
  ChannelContractSchema,
  ChannelCountContractSchema,
  PitchContractSchema,
  RenderRequestSchema,
  ArtStyleContractSchema,
  RenderInputsContractSchema,
  RenderOutputContractSchema,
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
  DriveTokenContract,
  OpenRouterKeyContract,
  AiResolveContract,
  AiResolveRequest,
  ChannelContract,
  ChannelCountContract,
  PitchContract,
  RenderRequest,
  ArtStyleContract,
  RenderInputsContract,
  RenderOutputContract,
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
