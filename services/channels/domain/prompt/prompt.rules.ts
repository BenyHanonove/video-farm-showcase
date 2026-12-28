// Shared prompt keys and record
import type { PromptKey, PromptRecord } from "@vf/shared";

// Domain types
import { PromptKeySchema, type PromptDto } from "@vf/channels/domain/prompt/prompt.schema";

// Key from a URL path, or null when there is no such prompt
export function parsePromptKey(raw: string | undefined): PromptKey | null {
  return PromptKeySchema.safeParse(raw).data ?? null;
}

// The owner's stored text, or the default when nothing is stored
export function toPromptDto(key: PromptKey, defaultTemplate: string, record?: PromptRecord): PromptDto {
  if (!record) return { key, template: defaultTemplate, defaultTemplate, custom: false };
  return {
    key,
    template: record.template,
    defaultTemplate,
    custom: true,
    ...(record.previous ? { previous: record.previous } : {}),
    version: record.version,
    timestamp: record.timestamp,
  };
}
