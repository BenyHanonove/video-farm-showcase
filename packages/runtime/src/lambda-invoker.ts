// AWS Lambda SDK client (only imported inside packages/runtime)
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";

// Shared layer contract and logger utilities
import {
  err,
  logger,
  type Invoker,
  type LayerClient,
  type LayerRequest,
  type LayerResponse,
  type LayerTarget,
  type RequestContext,
} from "@vf/shared";

// Minimal Lambda send interface for testability
export interface LambdaSendClient {
  send(command: InvokeCommand): Promise<{
    FunctionError?: string;
    Payload?: Uint8Array;
  }>;
}

export type TargetArnMap = Partial<Record<LayerTarget, string>>;

// Shared client reused across warm Lambda invocations
const defaultLambdaClient = new LambdaClient({});

// Read target layer ARNs from environment variables set by IaC
function defaultArnsFromEnv(): TargetArnMap {
  return {
    application: process.env.APPLICATION_ARN,
    infrastructure: process.env.INFRASTRUCTURE_ARN,
    domain: process.env.DOMAIN_ARN,
  };
}

// Identify transient AWS throttling errors eligible for one retry
function isThrottlingError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "TooManyRequestsException" ||
    error.name === "ThrottlingException" ||
    error.name === "ServiceException"
  );
}

// Invokes downstream layer Lambdas via AWS SDK with single throttling retry
export class LambdaInvoker implements Invoker {
  private readonly client: LambdaSendClient;
  private readonly arns: TargetArnMap;

  constructor(client: LambdaSendClient = defaultLambdaClient, arns: TargetArnMap = defaultArnsFromEnv()) {
    this.client = client;
    this.arns = arns;
  }

  // Call a target layer operation and return a typed LayerResponse
  async call<Res>(
    target: LayerTarget,
    op: string,
    payload: unknown,
    ctx: RequestContext,
  ): Promise<LayerResponse<Res>> {
    const arn = this.arns[target];
    if (!arn) {
      return err("Upstream", `Target layer ARN not configured for ${target}`);
    }

    const request: LayerRequest<unknown> = { op, payload, ctx };
    const command = new InvokeCommand({
      FunctionName: arn,
      Payload: Buffer.from(JSON.stringify(request)),
    });

    let result: { FunctionError?: string; Payload?: Uint8Array };
    try {
      result = await this.invokeWithSingleRetry(command);
    } catch (error) {
      logger.error(error, { target, op, requestId: ctx.requestId });
      return err("Upstream", `Failed to invoke ${target} layer`);
    }

    // Map unhandled Lambda crashes to Upstream without leaking stack traces
    if (result.FunctionError) {
      const bodyText = result.Payload ? new TextDecoder().decode(result.Payload) : "";
      logger.error(new Error(`Lambda FunctionError: ${result.FunctionError}`), {
        target,
        op,
        requestId: ctx.requestId,
        bodyText,
      });
      return err("Upstream", `Upstream ${target} layer error`);
    }

    if (!result.Payload) {
      return err("Upstream", `Empty payload from ${target} layer`);
    }

    try {
      return JSON.parse(new TextDecoder().decode(result.Payload)) as LayerResponse<Res>;
    } catch (error) {
      logger.error(error, { target, op, requestId: ctx.requestId });
      return err("Upstream", `Invalid JSON response from ${target} layer`);
    }
  }

  // Retry once on transient Lambda throttling errors
  private async invokeWithSingleRetry(command: InvokeCommand) {
    try {
      return await this.client.send(command);
    } catch (error) {
      if (!isThrottlingError(error)) throw error;
      return await this.client.send(command);
    }
  }
}

// Create typed per-target layer clients bound to a request context
export function createLayerClients(invoker: Invoker, ctx: RequestContext): {
  app: LayerClient;
  infra: LayerClient;
  domain: LayerClient;
} {
  return {
    app: {
      call: <Res>(op: string, payload: unknown) => invoker.call<Res>("application", op, payload, ctx),
    },
    infra: {
      call: <Res>(op: string, payload: unknown) => invoker.call<Res>("infrastructure", op, payload, ctx),
    },
    domain: {
      call: <Res>(op: string, payload: unknown) => invoker.call<Res>("domain", op, payload, ctx),
    },
  };
}
