// External schema validation library
import type { z } from "zod";

// Shared JSON value types
import type { JsonValue } from "@vf/shared/json/index";

// Internal layer response helpers and types
import { err, ok } from "@vf/shared/contracts/src/layer.contract";
import type { LayerResponse } from "@vf/shared/contracts/src/types/contracts.types";

function formatZodIssues(issues: ReadonlyArray<z.core.$ZodIssue>): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

// Convert Zod issues into a plain JSON-serializable array
export function zodIssuesToJson(issues: ReadonlyArray<z.core.$ZodIssue>): JsonValue[] {
  return issues.map((issue) => ({
    code: issue.code,
    path: issue.path.map((segment) => (typeof segment === "symbol" ? String(segment) : segment)),
    message: issue.message,
  }));
}

// Validate an inbound DTO and return Validation error with issue details on failure
export function parseInputDto<S extends z.ZodTypeAny>(
  schema: S,
  raw: z.input<S> | Record<string, string | number | boolean | null | undefined | object>,
  label: string,
): LayerResponse<z.output<S>> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    return err("Validation", `${label}: ${formatZodIssues(result.error.issues)}`, {
      issues: zodIssuesToJson(result.error.issues),
    });
  }
  return ok(result.data);
}

// Strictly validate an outbound DTO and return Upstream error if storage/extra fields leak
export function validateOutputDto<S extends z.ZodTypeAny>(
  schema: S,
  data: z.input<S>,
  label: string,
): LayerResponse<z.output<S>> {
  const result = schema.safeParse(data);
  if (!result.success) {
    return err("Upstream", `${label}: ${formatZodIssues(result.error.issues)}`, {
      issues: zodIssuesToJson(result.error.issues),
    });
  }
  return ok(result.data);
}
