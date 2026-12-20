// Shared env keys and stage type
import { EnvKey, type Stage } from "@vf/shared";

// Runtime Lambda invoker
import { LambdaInvoker } from "@vf/runtime";

// API route handler factory
import { createPitchesApiHandler } from "@vf/pitches/api/pitches.routes";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();
const stage: Stage = process.env[EnvKey.Stage] === "live" ? "live" : "dev";

// Composition root for vf-[dev-]pitches-api
export const handler = createPitchesApiHandler(invoker, stage);
