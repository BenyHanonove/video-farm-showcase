// Shared table schema, response helpers and request context
import { err, ok, PromptTableSchema, type LayerResponse, type PromptKey, type RequestContext } from "@vf/shared";

// Runtime CQRS write model and built-in prompts
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";
import { DEFAULT_PROMPTS } from "@vf/providers";

// Domain DTO projection
import { toPromptDto } from "@vf/channels/domain/prompt/prompt.rules";
import type { PromptDto, SavePromptInput } from "@vf/channels/domain/prompt/prompt.schema";

// Save the owner's text and keep the one before it; without a timestamp nothing may be stored yet
export async function savePrompt(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: SavePromptInput,
  ctx: RequestContext,
): Promise<LayerResponse<PromptDto>> {
  const { key, template, timestamp } = input;
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, PromptTableSchema);
  const res =
    timestamp === undefined
      ? await model.put(
          { owner: ctx.ownerId, promptKey: key, template, version: 1, timestamp: now, lastEditor: "api" },
          { conditionExpression: "attribute_not_exists(promptKey)" },
        )
      : await model.update(
          { owner: ctx.ownerId, promptKey: key },
          {
            UpdateExpression:
              "SET #previous = #template, #template = :template, #version = #version + :one, #timestamp = :now, #lastEditor = :editor",
            ConditionExpression: "#timestamp = :expected",
            ExpressionAttributeNames: {
              "#previous": "previous",
              "#template": "template",
              "#version": "version",
              "#timestamp": "timestamp",
              "#lastEditor": "lastEditor",
            },
            ExpressionAttributeValues: { ":template": template, ":one": 1, ":now": now, ":editor": "api", ":expected": timestamp },
            ReturnValues: "ALL_NEW",
          },
        );
  if (!res.ok) return res.error.type === "Conflict" ? err("Conflict", "Stale timestamp") : res;
  if (res.data === null) return err("Upstream", "Prompt update did not return the updated item");
  return ok(toPromptDto(key, DEFAULT_PROMPTS[key], res.data));
}

// Go back to the default; nothing stored is fine too
export async function resetPrompt(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { key: PromptKey },
  ctx: RequestContext,
): Promise<LayerResponse<PromptDto>> {
  const model = new DynamoWriteModel(writeClient, tableName, PromptTableSchema);
  const res = await model.delete({ owner: ctx.ownerId, promptKey: input.key });
  if (!res.ok) return res;
  return ok(toPromptDto(input.key, DEFAULT_PROMPTS[input.key]));
}
