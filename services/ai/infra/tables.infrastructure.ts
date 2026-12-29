// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// The four tables of the service
export interface AiTableResources {
  selection: aws.dynamodb.Table;
  catalog: aws.dynamodb.Table;
  channelModel: aws.dynamodb.Table;
  prompt: aws.dynamodb.Table;
}

// Provision the ai tables; nothing is published, because no other service may use them
export function createAiTables(stage: Stage): AiTableResources {
  const isLive = stage === "live";

  // The models each user selected (PK userId)
  const selection = new aws.dynamodb.Table("AiSelectionTable", {
    name: isLive ? "VF-Ai-Selection" : "VF-Dev-Ai-Selection",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "userId",
    attributes: [{ name: "userId", type: "S" }],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Per-user model catalog (PK owner, SK modelId)
  const catalog = new aws.dynamodb.Table("AiCatalogTable", {
    name: isLive ? "VF-Ai-Catalog" : "VF-Dev-Ai-Catalog",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "owner",
    rangeKey: "modelId",
    attributes: [
      { name: "owner", type: "S" },
      { name: "modelId", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Per-channel model overrides (PK channelId, SK step)
  const channelModel = new aws.dynamodb.Table("AiChannelModelTable", {
    name: isLive ? "VF-Ai-ChannelModel" : "VF-Dev-Ai-ChannelModel",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    rangeKey: "step",
    attributes: [
      { name: "channelId", type: "S" },
      { name: "step", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Per-user prompt overrides (PK owner, SK promptKey)
  const prompt = new aws.dynamodb.Table("AiPromptTable", {
    name: isLive ? "VF-Ai-Prompt" : "VF-Dev-Ai-Prompt",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "owner",
    rangeKey: "promptKey",
    attributes: [
      { name: "owner", type: "S" },
      { name: "promptKey", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  return { selection, catalog, channelModel, prompt };
}
