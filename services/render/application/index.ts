// Shared env keys
import { EnvKey, type Invoker } from "@vf/shared";

// Runtime layer handler wrapper and Lambda invoker
import { LambdaInvoker, createLayerHandler } from "@vf/runtime";

// Application query registry
import { createQueryHandlers } from "@vf/render/application/queries/index";

// Create application handler dispatching render.query.* ops
export function createRenderApplicationHandler(invoker: Invoker) {
  return createLayerHandler(createQueryHandlers(invoker));
}

const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 25_000 });

// Composition root for vf-[dev-]render-application
export const handler = createRenderApplicationHandler(invoker);

// Keep env reference explicit for SST wiring
export const REQUIRED_ENV = [EnvKey.InfrastructureArn, EnvKey.DomainArn] as const;
