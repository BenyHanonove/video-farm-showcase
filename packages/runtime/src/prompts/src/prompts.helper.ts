// Shared prompt keys, table schema and logger
import { logger, PromptTableSchema, type PromptKey } from "@vf/shared";

// CQRS read model
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime/db/index";

// Client and name of the table holding the users' own prompts
export interface PromptDeps {
  client: DynamoReadClient;
  table: string;
}

// The user's own instructions, or undefined for the default; a failed read is logged and never stops the work
export async function resolvePrompt(deps: PromptDeps, ownerId: string, key: PromptKey): Promise<string | undefined> {
  try {
    const res = await new DynamoReadModel(deps.client, deps.table, PromptTableSchema).get({ owner: ownerId, promptKey: key });
    if (res.ok) return res.data?.template;
    logger.error(new Error(res.error.message), { promptKey: key });
  } catch (error) {
    logger.error(error instanceof Error ? error : new Error(String(error)), { promptKey: key });
  }
  return undefined;
}
