// External schema validation
import type { z } from "zod";

// Shared layer contract, DTO helpers, and JSON types
import { zodIssuesToJson } from "@vf/shared/contracts/index";
import type { JsonValue } from "@vf/shared/json/index";
import { err, ok, type LayerResponse } from "@vf/shared/contracts/index";

// Internal DynamoDB types
import type { DynamoAttributeRecord, DynamoItemValue } from "@vf/runtime/db/src/types/dynamo.types";

function formatZodIssues(issues: ReadonlyArray<z.core.$ZodIssue>): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

export function isConditionalCheckFailed(cause: Error | { name?: string } | undefined): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    cause.name === "ConditionalCheckFailedException"
  );
}

export function toDynamoItem<T>(value: T): Record<string, DynamoItemValue> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const out: Record<string, DynamoItemValue> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = v;
  }
  return out;
}

export function validateRecord<TRecordSchema extends z.ZodTypeAny>(
  schema: TRecordSchema,
  raw: z.input<TRecordSchema> | DynamoAttributeRecord | JsonValue,
  label: string,
  errorType: "Upstream" | "Validation",
): LayerResponse<z.output<TRecordSchema>> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    return err(errorType, `${label}: ${formatZodIssues(result.error.issues)}`, {
      issues: zodIssuesToJson(result.error.issues),
    });
  }
  return ok(result.data);
}
