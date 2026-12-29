// External schema validation library
import { z } from "zod";

// Shared id schema
import { UlidSchema } from "@vf/shared/contracts/src/consts/base.consts";

// An art style as other services see it
export const ArtStyleContractSchema = z
  .object({
    id: UlidSchema,
    name: z.string().min(1).max(80),
    basePrompt: z.string().min(1).max(2000),
    negativePrompt: z.string().max(1000).optional(),
    palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/, "palette entries must be #RRGGBB hex colors")).max(8),
    aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  })
  .strict();

export type ArtStyleContract = z.infer<typeof ArtStyleContractSchema>;
