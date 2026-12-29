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
import { isThrottleError, isTransientAwsError, withRetry } from "@vf/runtime/retry/index";
import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
} from "@vf/runtime/lambda/src/consts/lambda.consts";
import type {
  LambdaInvokerOptions,
  LambdaSendClient,
  TargetArnMap,
} from "@vf/runtime/lambda/src/types/lambda.types";

// Shared client reused across warm Lambda invocations; SDK retries are off because they could re-run a paid op
const defaultLambdaClient = new LambdaClient({ maxAttempts: 1 });

// Read target layer ARNs from environment variables set by IaC
function defaultArnsFromEnv(): TargetArnMap {
  return {
    application: process.env[EnvKey.ApplicationArn],
    infrastructure: process.env[EnvKey.InfrastructureArn],
    domain: process.env[EnvKey.DomainArn],
  };
}

// Op name suffix allowlist safe to retry after uncertain failures (timeout/5xx)
const IDEMPOTENT_OP_SEGMENT_RE =
  /^(get|getById|list[A-Za-z]*|resolveStep|status|isModelValid|compute|validate[A-Za-z]*|models)$/;

// Check whether an operation name is idempotent by allowlisted suffix or explicit set
export function isIdempotentOp(op: string, extra?: ReadonlySet<string>): boolean {
  if (extra?.has(op)) {
    return true;
  }
  const lastSegment = op.split(".").pop() ?? "";
  return IDEMPOTENT_OP_SEGMENT_RE.test(lastSegment);
}

// Invokes downstream layer Lambdas via AWS SDK with idempotency-aware retries
export class LambdaInvoker implements Invoker {
  private readonly client: LambdaSendClient;
  private readonly arns: TargetArnMap;
  private readonly options: LambdaInvokerOptions;
  private readonly idempotentOps?: ReadonlySet<string>;

  constructor(
    client: LambdaSendClient = defaultLambdaClient,
    arns: TargetArnMap = defaultArnsFromEnv(),
    options: LambdaInvokerOptions = {},
  ) {
    this.client = client;
    this.arns = arns;
    this.options = options;
    this.idempotentOps = options.idempotentOps;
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

    const idempotent = target === "domain" || isIdempotentOp(op, this.idempotentOps);
    const maxAttempts = this.options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const isRetryable = idempotent ? isTransientAwsError : isThrottleError;

    let result: { FunctionError?: string; Payload?: Uint8Array };
    try {
      result = await withRetry(
        (_attempt, signal) => this.client.send(command, { abortSignal: signal }),
        {
          maxAttempts,
          baseDelayMs: this.options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS,
          maxDelayMs: this.options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
          attemptTimeoutMs,
          isRetryable,
          sleep: this.options.sleep,
          random: this.options.random,
        },
      );
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { target, op, functionName: arn, requestId: ctx.requestId });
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
        functionName: arn,
        requestId: ctx.requestId,
        ...(errorType !== undefined ? { errorType } : {}),
        ...(errorMessage !== undefined && !this.options.hideCalleeDetail ? { errorMessage } : {}),
        ...(process.env[EnvKey.LogStacks] === "1" && !this.options.hideCalleeDetail ? { bodyText } : {}),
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
      // A parser message quotes the reply text, so it is replaced when the detail is hidden
      const cause = error instanceof Error ? error : new Error(String(error));
      logger.error(this.options.hideCalleeDetail ? new Error("Invalid JSON reply") : cause, { target, op, functionName: arn, requestId: ctx.requestId });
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
