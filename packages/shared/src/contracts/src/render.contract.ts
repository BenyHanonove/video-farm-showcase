// External schema validation library
import { z } from "zod";

// Shared id schema
import { UlidSchema } from "@vf/shared/contracts/src/consts/base.consts";

// One render attempt handed from the videos state machine to the render service
export const RenderRequestSchema = z
  .object({
    jobId: UlidSchema,
    videoId: UlidSchema,
    channelId: UlidSchema,
    ownerId: z.string().min(1),
    attempt: z.number().int().nonnegative(),
    manifestKey: z.string().min(1).max(200),
    taskToken: z.string().min(1).max(4096),
  })
  .strict();

export type RenderRequest = z.infer<typeof RenderRequestSchema>;
