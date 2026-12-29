// External schema validation library
import { z } from "zod";

// Shared timestamp schema
import { TimestampSchema } from "@vf/shared/contracts/src/consts/base.consts";

// The owner's OpenRouter key, returned only by the account secret function
export const OpenRouterKeyContractSchema = z.object({ apiKey: z.string().min(1) }).strict();

// A short-lived Drive access token; strict so a refresh token or client secret can never ride along
export const DriveTokenContractSchema = z.discriminatedUnion("connected", [
  z.object({ connected: z.literal(false) }).strict(),
  z.object({ connected: z.literal(true), accessToken: z.string().min(1), expiresAt: TimestampSchema }).strict(),
]);

export type OpenRouterKeyContract = z.infer<typeof OpenRouterKeyContractSchema>;
export type DriveTokenContract = z.infer<typeof DriveTokenContractSchema>;
