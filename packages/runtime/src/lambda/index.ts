// Lambda subject: inter-layer invocation and handler factory
import {
  createLayerClients,
  LambdaInvoker,
  NON_IDEMPOTENT_OPS,
  type LambdaInvokerOptions,
  type LambdaSendClient,
  type TargetArnMap,
} from "@vf/runtime/lambda/src/lambdaInvoker.client";
import {
  createLayerHandler,
  type LayerPayload,
  type LayerRegistry,
  type OpHandler,
} from "@vf/runtime/lambda/src/layer.handler";

export { createLayerClients, createLayerHandler, LambdaInvoker, NON_IDEMPOTENT_OPS };
export type {
  LambdaInvokerOptions,
  LambdaSendClient,
  LayerPayload,
  LayerRegistry,
  OpHandler,
  TargetArnMap,
};
