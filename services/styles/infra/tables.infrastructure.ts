// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the styles table; nothing is published, because no other service may use it
export function createStylesTables(stage: Stage) {
  const isLive = stage === "live";

  // Art styles per user (PK owner, SK id)
  const style = new aws.dynamodb.Table("StylesStyleTable", {
    name: isLive ? "VF-Styles-Style" : "VF-Dev-Styles-Style",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "owner",
    rangeKey: "id",
    attributes: [
      { name: "owner", type: "S" },
      { name: "id", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  return { style };
}
