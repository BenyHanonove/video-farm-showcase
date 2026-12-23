// Lambda subject: inter-layer invocation, handler factory, constants, and types
import {
  BACKGROUND_ATTEMPT_TIMEOUT_MS,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
} from "@vf/runtime/lambda/src/consts/lambda.consts";
import { createLayerClients, isIdempotentOp, LambdaInvoker } from "@vf/runtime/lambda/src/lambdaInvoker.client";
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
  BACKGROUND_ATTEMPT_TIMEOUT_MS,
  createLayerClients,
  createLayerHandler,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  isIdempotentOp,
  LambdaInvoker,
};
export type {
  LambdaInvokerOptions,
  LambdaSendClient,
  LayerPayload,
  LayerRegistry,
  OpHandler,
  TargetArnMap,
};
