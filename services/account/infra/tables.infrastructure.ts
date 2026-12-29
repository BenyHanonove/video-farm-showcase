// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the settings table; nothing is published, because no other service may use it
export function createAccountTables(stage: Stage) {
  const isLive = stage === "live";

  // Per-user key flag and Drive link date (PK userId)
  const settingsTable = new aws.dynamodb.Table("AccountSettingsTable", {
    name: isLive ? "VF-Account-Settings" : "VF-Dev-Account-Settings",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "userId",
    attributes: [{ name: "userId", type: "S" }],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  return { settingsTable };
}
