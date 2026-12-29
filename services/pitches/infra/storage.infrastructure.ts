// Shared stage type and the private bucket builder
import type { Stage } from "@vf/shared";
import { createServiceAssetsBucket, type LifecycleRuleSpec } from "@vf/runtime/infra/assetsBucket.infra";

// Pitch pictures live 30 days; on the versioned live bucket their old versions go too
export function buildPitchesLifecycle(isLive: boolean): LifecycleRuleSpec[] {
  return [
    { id: "expire-pitch-concepts", status: "Enabled", filter: { prefix: "pitches/" }, expiration: { days: 30 } },
    ...(isLive
      ? [{ id: "expire-noncurrent", status: "Enabled" as const, filter: { prefix: "" }, noncurrentVersionExpiration: { noncurrentDays: 30 } }]
      : []),
  ];
}

// Provision the bucket of the pitch pictures
export function createPitchesBucket(stage: Stage, accountId: string) {
  const isLive = stage === "live";
  return createServiceAssetsBucket(stage, isLive, accountId, "pitches", buildPitchesLifecycle(isLive));
}
