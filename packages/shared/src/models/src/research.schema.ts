// External schema validation library
import { z } from "zod";

// A researched claim; the source is optional, but a given one must be a web URL
export const ResearchFactSchema = z
  .object({
    claim: z.string().min(1),
    sourceUrl: z.url({ protocol: /^https?$/ }).optional(),
  })
  .strict();

// Research behind a pitch, written by the AI or by the owner
export const ResearchSchema = z
  .object({
    origin: z.enum(["ai", "owner"]),
    notes: z.string().max(20000),
    facts: z.array(ResearchFactSchema).max(100),
  })
  .strict();

export type ResearchFact = z.infer<typeof ResearchFactSchema>;
export type Research = z.infer<typeof ResearchSchema>;
