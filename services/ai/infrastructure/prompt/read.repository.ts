// Shared prompt keys, response helpers and request context
import { ok, PROMPT_KEYS, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model and built-in prompts
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";
import { DEFAULT_PROMPTS } from "@vf/providers";

// Table schema and DTO projection
import { toPromptDto } from "@vf/ai/domain/prompt/prompt.rules";
import { AiPromptTableSchema, type AiPromptRecord, type PromptDto } from "@vf/ai/domain/prompt/prompt.schema";

// Every editable prompt with its default, in pipeline order
export async function listPrompts(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<PromptDto[]>> {
  const model = new DynamoReadModel(client, tableName, AiPromptTableSchema);
  const stored = new Map<string, AiPromptRecord>();
  let lastKey: Record<string, string | number> | undefined;

  do {
    const res = await model.query({
      KeyConditionExpression: "#owner = :owner",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ctx.ownerId },
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    });
    if (!res.ok) return res;
    for (const record of res.data.items) stored.set(record.promptKey, record);
    lastKey = res.data.lastEvaluatedKey;
  } while (lastKey);

  return ok(PROMPT_KEYS.map((key) => toPromptDto(key, DEFAULT_PROMPTS[key], stored.get(key))));
}
