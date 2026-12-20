// Auth subject: JWT claim parsing and Cognito role guards
import { parseClaims, type AuthClaims } from "@vf/runtime/auth/src/claims.auth";
import { RolesGuard, type GuardResult } from "@vf/runtime/auth/src/roles.guard";

export { parseClaims, RolesGuard };
export type { AuthClaims, GuardResult };
