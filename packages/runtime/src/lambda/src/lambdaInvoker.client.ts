// AWS Lambda SDK client (only imported inside packages/runtime)
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";

// Shared layer contract, logger, and retry utilities
import {
  EnvKey,
  err,
  logger,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type LayerClient,
  type LayerRequest,
  type LayerResponse,
  type LayerTarget,
  type LogMeta,
  type RequestContext,
} from "@vf/shared";
import { isTransientAwsError, withRetry } from "@vf/runtime/retry/index";
import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  NON_IDEMPOTENT_OPS,
} from "@vf/runtime/lambda/src/consts/lambda.consts";
import type {
  LambdaInvokerOptions,
  LambdaSendClient,
  TargetArnMap,
} from "@vf/runtime/lambda/src/types/lambda.types";

// Shared client reused across warm Lambda invocations
const defaultLambdaClient = new LambdaClient({});

// Read target layer ARNs from environment variables set by IaC
function defaultArnsFromEnv(): TargetArnMap {
  return {
    application: process.env[EnvKey.ApplicationArn],
    infrastructure: process.env[EnvKey.InfrastructureArn],
    domain: process.env[EnvKey.DomainArn],
  };
}

// Invokes downstream layer Lambdas via AWS SDK with timeout and jittered transient retries
export class LambdaInvoker implements Invoker {
  private readonly client: LambdaSendClient;
  private readonly arns: TargetArnMap;
  private readonly options: LambdaInvokerOptions;
  private readonly nonIdempotentOps: ReadonlySet<string>;

  constructor(
    client: LambdaSendClient = defaultLambdaClient,
    arns: TargetArnMap = defaultArnsFromEnv(),
    options: LambdaInvokerOptions = {},
  ) {
    this.client = client;
    this.arns = arns;
    this.options = options;
    this.nonIdempotentOps = options.nonIdempotentOps ?? NON_IDEMPOTENT_OPS;
  }

  // Call a target layer operation and return a typed LayerResponse
  async call<Res>(
    target: LayerTarget,
    op: string,
    payload: JsonValue | object,
    ctx: RequestContext,
    attemptTimeoutMs: number = this.options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS,
  ): Promise<LayerResponse<Res>> {
    const arn = this.arns[target];
    if (!arn) {
      return err("Upstream", `Target layer ARN not configured for ${target}`);
    }

    const request: LayerRequest<JsonValue | object> = { op, payload, ctx };
    const command = new InvokeCommand({
      FunctionName: arn,
      Payload: Buffer.from(JSON.stringify(request)),
    });

    const maxAttempts = this.nonIdempotentOps.has(op)
      ? 1
      : (this.options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);

    let result: { FunctionError?: string; Payload?: Uint8Array };
    try {
      result = await withRetry(
        (_attempt, signal) => this.client.send(command, { abortSignal: signal }),
        {
          maxAttempts,
          baseDelayMs: this.options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS,
          maxDelayMs: this.options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
          attemptTimeoutMs,
          isRetryable: isTransientAwsError,
          sleep: this.options.sleep,
          random: this.options.random,
        },
      );
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { target, op, requestId: ctx.requestId });
      return err("Upstream", `Failed to invoke ${target} layer`);
    }

    // Map unhandled Lambda crashes to Upstream without leaking stack traces
    if (result.FunctionError) {
      const bodyText = result.Payload ? new TextDecoder().decode(result.Payload) : "";
      let errorType: string | undefined;
      let errorMessage: string | undefined;
      try {
        const parsed = JSON.parse(bodyText) as JsonValue;
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          const obj = parsed as JsonObject;
          if (typeof obj.errorType === "string") errorType = obj.errorType;
          if (typeof obj.errorMessage === "string") errorMessage = obj.errorMessage;
        }
      } catch {
        // Non-JSON FunctionError payload; omit raw body unless LOG_STACKS=1
      }
      const meta: LogMeta = {
        target,
        op,
        requestId: ctx.requestId,
        ...(errorType !== undefined ? { errorType } : {}),
        ...(errorMessage !== undefined ? { errorMessage } : {}),
        ...(process.env[EnvKey.LogStacks] === "1" ? { bodyText } : {}),
      };
      logger.error(new Error(`Lambda FunctionError: ${result.FunctionError}`), meta);
      return err("Upstream", `Upstream ${target} layer error`);
    }

    if (!result.Payload) {
      return err("Upstream", `Empty payload from ${target} layer`);
    }

    try {
      return JSON.parse(new TextDecoder().decode(result.Payload)) as LayerResponse<Res>;
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { target, op, requestId: ctx.requestId });
      return err("Upstream", `Invalid JSON response from ${target} layer`);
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
      call: <Res>(op: string, payload: JsonValue | object) => invoker.call<Res>("application", op, payload, ctx),
    },
    infra: {
      call: <Res>(op: string, payload: JsonValue | object) => invoker.call<Res>("infrastructure", op, payload, ctx),
    },
    domain: {
      call: <Res>(op: string, payload: JsonValue | object) => invoker.call<Res>("domain", op, payload, ctx),
    },
  };
}
