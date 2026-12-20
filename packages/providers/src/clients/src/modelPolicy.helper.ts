// Shared typed errors and provider/stage unions
import { DomainException, type ProviderName, type Stage } from "@vf/shared";

// Refuse the mock provider on live stages
export function assertProviderAllowed(provider: ProviderName, stage: Stage): void {
  if (provider === "mock" && stage === "live") {
    throw new DomainException("Policy", "The mock provider is not allowed on live");
  }
}
