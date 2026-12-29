// External schema validation library
import { z } from "zod";

// Research shape shared with the pitch records
import { ResearchSchema } from "@vf/shared/models/src/research.schema";

// The pitch fields a video build reads; the thumbnail arrives as a presigned URL, never as a storage key
export const PitchContractSchema = z
  .object({
    title: z.string().optional(),
    status: z.string().optional(),
    brief: z.record(z.string(), z.json()).optional(),
    summary: z.string().optional(),
    productionPrompt: z.string().optional(),
    targetMinutes: z.number().optional(),
    maxSecondsPerImage: z.number().optional(),
    research: ResearchSchema.optional(),
    thumbnailUrl: z.url().optional(),
    thumbText: z.string().optional(),
    source: z.string().optional(),
  })
  .strict();

export type PitchContract = z.infer<typeof PitchContractSchema>;
