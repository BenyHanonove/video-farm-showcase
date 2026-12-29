// Service subject: calls from one service to another service's Lambda
import { callService, serviceFunctionName } from "@vf/runtime/service/src/serviceClient.client";
import type { ServiceTarget } from "@vf/runtime/service/src/serviceClient.client";

export { callService, serviceFunctionName };
export type { ServiceTarget };
