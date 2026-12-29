// External schema validation library
import { z } from "zod";

// Fresh URLs for one render attempt; stale means the attempt was superseded and must be skipped
export const RenderInputsContractSchema = z.discriminatedUnion("stale", [
  z.object({ stale: z.literal(true) }).strict(),
  z.object({ stale: z.literal(false), manifestUrl: z.url(), assetUrls: z.record(z.string(), z.url()) }).strict(),
]);

// Where the render worker uploads the finished video
export const RenderOutputContractSchema = z.object({ key: z.string().min(1), url: z.url() }).strict();

export type RenderInputsContract = z.infer<typeof RenderInputsContractSchema>;
export type RenderOutputContract = z.infer<typeof RenderOutputContractSchema>;
