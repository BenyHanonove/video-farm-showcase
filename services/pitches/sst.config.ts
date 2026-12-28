/// <reference path="./.sst/platform/config.d.ts" />

// Pitches microservice SST app (generation, dedupe, revise, approve/reject/batch)
export default $config({
  app(input) {
    return {
      name: "vf-pitches",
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
    if ($app.stage !== "live" && $app.stage !== "dev") {
      throw new Error(`Only "dev" or "live", got "${$app.stage}".`);
    }

    const stage = $app.stage;
    const isLive = stage === "live";

    const aws = await import("@pulumi/aws");
    const { createPitchesTables } = await import("@vf/pitches/infra/tables.infrastructure");
    const { createPitchesLayers } = await import("@vf/pitches/infra/layers.infrastructure");
    const { createPitchesApi } = await import("@vf/pitches/infra/api.infrastructure");

    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and CI permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Pitches/, "").toLowerCase();
      args.name ??= isLive ? `vf-pitches-${layer}` : `vf-dev-pitches-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-ci-permissions-boundary`;
        },
      };
    });
    const param = async (name: string) => (await aws.ssm.getParameter({ name })).value;

    const userPoolId = await param(`/vf/${stage}/cognito/user-pool-id`);
    const clientId = await param(`/vf/${stage}/cognito/client-id`);
    const eventBusName = await param(`/vf/${stage}/events/bus-name`);
    const eventBusArn = await param(`/vf/${stage}/events/bus-arn`);
    const assetsBucket = await param(`/vf/${stage}/assets/bucket`);
    const channelTableName = await param(`/vf/${stage}/channels/tables/channel/name`);
    const channelTableArn = await param(`/vf/${stage}/channels/tables/channel/arn`);
    const artStyleTableName = await param(`/vf/${stage}/channels/tables/art-style/name`);
    const artStyleTableArn = await param(`/vf/${stage}/channels/tables/art-style/arn`);
    const promptTableName = await param(`/vf/${stage}/channels/tables/prompt/name`);
    const promptTableArn = await param(`/vf/${stage}/channels/tables/prompt/arn`);
    const modelTableName = await param(`/vf/${stage}/channels/tables/model-setting/name`);
    const modelTableArn = await param(`/vf/${stage}/channels/tables/model-setting/arn`);
    const modelCatalogTableName = await param(`/vf/${stage}/channels/tables/model-catalog/name`);
    const modelCatalogTableArn = await param(`/vf/${stage}/channels/tables/model-catalog/arn`);
    const userSettingsTableName = await param(`/vf/${stage}/channels/tables/user-settings/name`);
    const userSettingsTableArn = await param(`/vf/${stage}/channels/tables/user-settings/arn`);
    const alertsTopicArn = await param(`/vf/${stage}/alerts/topic-arn`);

    const { pitchTable, pitchChatTable } = createPitchesTables(stage, isLive);
    const { apiFn } = createPitchesLayers(
      stage,
      pitchTable,
      pitchChatTable,
      {
        accountId,
        channelTableName,
        channelTableArn,
        artStyleTableName,
        artStyleTableArn,
        promptTableName,
        promptTableArn,
        modelTableName,
        modelTableArn,
        modelCatalogTableName,
        modelCatalogTableArn,
        userSettingsTableName,
        userSettingsTableArn,
        assetsBucket,
        eventBusName,
        eventBusArn,
      },
      alertsTopicArn,
    );
    const { api } = createPitchesApi(stage, apiFn, userPoolId, clientId, eventBusName);

    return {
      apiUrl: api.apiEndpoint,
      pitchTableName: pitchTable.name,
    };
  },
});
