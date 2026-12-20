// Lambda subject: inter-layer invocation, handler factory, constants, and types
import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  NON_IDEMPOTENT_OPS,
} from "@vf/runtime/lambda/src/consts/lambda.consts";
import { createLayerClients, LambdaInvoker } from "@vf/runtime/lambda/src/lambdaInvoker.client";
import { createLayerHandler } from "@vf/runtime/lambda/src/layer.handler";
import type {
  LambdaInvokerOptions,
  LambdaSendClient,
  LayerPayload,
  LayerRegistry,
  OpHandler,
  TargetArnMap,
} from "@vf/runtime/lambda/src/types/lambda.types";

export {
  createLayerClients,
  createLayerHandler,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  LambdaInvoker,
  NON_IDEMPOTENT_OPS,
};
export type {
  LambdaInvokerOptions,
  LambdaSendClient,
  LayerPayload,
  LayerRegistry,
  OpHandler,
  TargetArnMap,
};
