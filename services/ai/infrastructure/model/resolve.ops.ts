// External AWS SSM SDK client
import type { SSMClient } from "@aws-sdk/client-ssm";

// Shared request and reply contract, DTO parser and response helpers
import {
  AiResolveRequestSchema,
  ok,
  parseInputDto,
  type AiResolveContract,
  type AiResolveRequest,
  type JsonObject,
  type LayerResponse,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime CQRS read client
import type { DynamoReadClient } from "@vf/runtime";

// Model and prompt lookups
import { resolvePrompt } from "@vf/ai/infrastructure/model/prompt.helper";
import { resolveModelStep } from "@vf/ai/infrastructure/model/read.repository";
import { resolveUserModel } from "@vf/ai/infrastructure/model/userModel.helper";

// Clients and table names the lookup reads with
export interface AiResolveDeps {
  client: DynamoReadClient;
  ssm: SSMClient;
  tables: { selection: string; catalog: string; channelModel: string; prompt: string };
  stage: Stage;
}

type ModelContract = NonNullable<AiResolveContract["model"]>;

// Effective model of a step; clips are expensive, so video has no override or default, only the user's own selection
async function resolveModel(
  deps: AiResolveDeps,
  request: AiResolveRequest,
  ctx: RequestContext,
): Promise<LayerResponse<AiResolveContract["model"]>> {
  const { client, ssm, tables, stage } = deps;
  const { channelId, step } = request;
  const res =
    step === "video"
      ? await resolveUserModel(client, tables, ctx.ownerId, step)
      : await resolveModelStep(client, ssm, tables.channelModel, stage, channelId, step, ctx, tables);
  if (!res.ok) return res;
  if (res.data === null) return ok(null);
  const { provider, model, params, fallbackModel } = res.data;
  return ok({ provider, model, params: params as ModelContract["params"], ...(fallbackModel ? { fallbackModel } : {}) });
}

// The model, and the caller's own prompt when asked for, that another service should use for a step
export async function resolveAi(deps: AiResolveDeps, payload: JsonObject, ctx: RequestContext): Promise<LayerResponse<AiResolveContract>> {
  const request = parseInputDto(AiResolveRequestSchema, payload, "AiResolveRequest");
  if (!request.ok) return request;

  const { promptKey } = request.data;
  const [model, prompt] = await Promise.all([
    resolveModel(deps, request.data, ctx),
    promptKey ? resolvePrompt({ client: deps.client, table: deps.tables.prompt }, ctx.ownerId, promptKey) : undefined,
  ]);
  if (!model.ok) return model;
  return ok({ model: model.data, ...(prompt === undefined ? {} : { prompt }) });
}
