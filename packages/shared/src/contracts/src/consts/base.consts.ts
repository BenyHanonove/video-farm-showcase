// External schema validation library
import { z } from "zod";

// Shared ULID validator
import { isValidUlid } from "@vf/shared/utils/index";

// Crockford base32 ULID schema
export const UlidSchema: z.ZodString = z.string().refine(isValidUlid, {
  message: "Invalid ULID",
});

// Positive finite integer epoch timestamp schema
export const TimestampSchema: z.ZodNumber = z.number().int().positive().finite();

// Deployment stage schema
export const StageSchema = z.enum(["dev", "live"]);

// Allowed record editor source schema
export const LastEditorSchema = z.enum([
  "api",
  "worker",
  "workflow",
  "reconciler",
  "dlq",
  "system",
]);
