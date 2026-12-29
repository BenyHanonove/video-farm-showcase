// External schema validation library
import { z } from "zod";

// Model steps, prompt keys and the shared id schema
import { MODEL_STEP_VALUES } from "@vf/shared/config/src/consts/modelSteps.consts";
import { UlidSchema } from "@vf/shared/contracts/src/consts/base.consts";
import { PROMPT_KEYS } from "@vf/shared/models/src/consts/promptKeys.consts";

// Which model (and prompt) to use for one step, optionally for one channel
export const AiResolveRequestSchema = z
  .object({
    channelId: UlidSchema.optional(),
    step: z.enum([...MODEL_STEP_VALUES, "video"]),
    promptKey: z.enum(PROMPT_KEYS).optional(),
  })
  .strict();

// Effective model setting of a step; null when none is configured
const ModelStepConfigContractSchema = z
  .object({
    provider: z.enum(["openrouter", "mock"]),
    model: z.string().min(1),
    params: z.record(z.string(), z.json()),
    fallbackModel: z.string().min(1).optional(),
  })
  .strict();

export const AiResolveContractSchema = z
  .object({ model: ModelStepConfigContractSchema.nullable(), prompt: z.string().optional() })
  .strict();

export type AiResolveRequest = z.infer<typeof AiResolveRequestSchema>;
export type AiResolveContract = z.infer<typeof AiResolveContractSchema>;
