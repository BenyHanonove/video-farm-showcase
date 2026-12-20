// Shared stage type
import type { Stage } from "@vf/shared";

// Runtime Lambda invoker
import { LambdaInvoker } from "@vf/runtime";

// API route handler factory
import { createProductionApiHandler } from "@vf/production/api/production.routes";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();
const stage: Stage = process.env.STAGE === "live" ? "live" : "dev";

// Composition root for vf-[dev-]production-api
export const handler = createProductionApiHandler(invoker, stage);
