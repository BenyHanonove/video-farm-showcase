// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Channel, ModelSetting, ModelCatalog, UserSettings, ArtStyle, and Prompt DynamoDB tables and publish identifiers to SSM
export function createChannelsTables(stage: Stage, isLive: boolean) {
  const channelTableName = isLive ? "VF-Channel" : "VF-Dev-Channel";
  const modelTableName = isLive ? "VF-ModelSetting" : "VF-Dev-ModelSetting";
  const catalogTableName = isLive ? "VF-ModelCatalog" : "VF-Dev-ModelCatalog";
  const userSettingsTableName = isLive ? "VF-UserSettings" : "VF-Dev-UserSettings";

  // Main channel table with composite key (owner, id) and name# guard items
  const channelTable = new aws.dynamodb.Table("ChannelTable", {
    name: channelTableName,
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

  // Per-channel model override registry (PK channelId, SK step)
  const modelSettingTable = new aws.dynamodb.Table("ModelSettingTable", {
    name: modelTableName,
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

  // Per-user OpenRouter model catalog (PK owner, SK modelId)
  const modelCatalogTable = new aws.dynamodb.Table("ModelCatalogTable", {
    name: catalogTableName,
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

  // Per-user active model selection and key flag (PK userId)
  const userSettingsTable = new aws.dynamodb.Table("UserSettingsTable", {
    name: userSettingsTableName,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "userId",
    attributes: [{ name: "userId", type: "S" }],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Per-user art styles (PK owner, SK id)
  const artStyleTable = new aws.dynamodb.Table("ArtStyleTable", {
    name: isLive ? "VF-ArtStyle" : "VF-Dev-ArtStyle",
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

  // Per-user prompt overrides (PK owner, SK promptKey)
  const promptTable = new aws.dynamodb.Table("PromptTable", {
    name: isLive ? "VF-Prompt" : "VF-Dev-Prompt",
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

  // Publish table identifiers to SSM for downstream read-only consumers
  new aws.ssm.Parameter("SsmChannelTableName", {
    name: `/vf/${stage}/channels/tables/channel/name`,
    type: "String",
    value: channelTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmChannelTableArn", {
    name: `/vf/${stage}/channels/tables/channel/arn`,
    type: "String",
    value: channelTable.arn,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmModelTableName", {
    name: `/vf/${stage}/channels/tables/model-setting/name`,
    type: "String",
    value: modelSettingTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmModelTableArn", {
    name: `/vf/${stage}/channels/tables/model-setting/arn`,
    type: "String",
    value: modelSettingTable.arn,
    overwrite: true,
  });

  new aws.ssm.Parameter("SsmModelCatalogTableName", {
    name: `/vf/${stage}/channels/tables/model-catalog/name`,
    type: "String",
    value: modelCatalogTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmModelCatalogTableArn", {
    name: `/vf/${stage}/channels/tables/model-catalog/arn`,
    type: "String",
    value: modelCatalogTable.arn,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmUserSettingsTableName", {
    name: `/vf/${stage}/channels/tables/user-settings/name`,
    type: "String",
    value: userSettingsTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmUserSettingsTableArn", {
    name: `/vf/${stage}/channels/tables/user-settings/arn`,
    type: "String",
    value: userSettingsTable.arn,
    overwrite: true,
  });

  new aws.ssm.Parameter("SsmArtStyleTableName", {
    name: `/vf/${stage}/channels/tables/art-style/name`,
    type: "String",
    value: artStyleTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmArtStyleTableArn", {
    name: `/vf/${stage}/channels/tables/art-style/arn`,
    type: "String",
    value: artStyleTable.arn,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmPromptTableName", {
    name: `/vf/${stage}/channels/tables/prompt/name`,
    type: "String",
    value: promptTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmPromptTableArn", {
    name: `/vf/${stage}/channels/tables/prompt/arn`,
    type: "String",
    value: promptTable.arn,
    overwrite: true,
  });

  return { channelTable, modelSettingTable, modelCatalogTable, userSettingsTable, artStyleTable, promptTable };
}
