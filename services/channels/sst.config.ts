/// <reference path="./.sst/platform/config.d.ts" />

// Channels microservice SST app (complete bible + model settings)
export default $config({
  app(input) {
    return {
      name: "vf-channels",
      removal: input?.stage === "live" ? "retain" : "remove",
      protect: input?.stage === "live",
      home: "aws",
      providers: {
        aws: {
          region: "eu-west-1",
          ...(process.env.CI ? {} : process.env.AWS_PROFILE ? { profile: process.env.AWS_PROFILE } : {}),
        },
      },
    };
  },
  async run() {
    // Reject unknown stages before touching AWS resources
    if ($app.stage !== "live" && $app.stage !== "dev") {
      throw new Error(`Only "dev" or "live", got "${$app.stage}".`);
    }

    const stage = $app.stage;
    const isLive = stage === "live";

    // Dynamic imports required by SST config loader
    const aws = await import("@pulumi/aws");
    const { createChannelsTables } = await import("@vf/channels/infra/tables.infrastructure");
    const { createChannelsLayers } = await import("@vf/channels/infra/layers.infrastructure");
    const { createChannelsApi } = await import("@vf/channels/infra/api.infrastructure");

    // Discover core Cognito and EventBridge identifiers exclusively through SSM
    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and CI permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Channels/, "").toLowerCase();
      args.name ??= isLive ? `vf-channels-${layer}` : `vf-dev-channels-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-ci-permissions-boundary`;
        },
      };
    });
    const userPoolId = (await aws.ssm.getParameter({ name: `/vf/${stage}/cognito/user-pool-id` })).value;
    const clientId = (await aws.ssm.getParameter({ name: `/vf/${stage}/cognito/client-id` })).value;
    const eventBusName = (await aws.ssm.getParameter({ name: `/vf/${stage}/events/bus-name` })).value;
    const eventBusArn = (await aws.ssm.getParameter({ name: `/vf/${stage}/events/bus-arn` })).value;
    const alertsTopicArn = (await aws.ssm.getParameter({ name: `/vf/${stage}/alerts/topic-arn` })).value;

    const { channelTable, modelSettingTable, modelCatalogTable, userSettingsTable, artStyleTable, promptTable } = createChannelsTables(stage, isLive);
    const { apiFn } = createChannelsLayers(stage, accountId, channelTable, modelSettingTable, modelCatalogTable, userSettingsTable, artStyleTable, promptTable, eventBusName, eventBusArn, alertsTopicArn);
    const { api } = createChannelsApi(stage, apiFn, userPoolId, clientId, eventBusName);

    return {
      apiUrl: api.apiEndpoint,
      channelTableName: channelTable.name,
      modelSettingTableName: modelSettingTable.name,
      modelCatalogTableName: modelCatalogTable.name,
      userSettingsTableName: userSettingsTable.name,
    };
  },
});
