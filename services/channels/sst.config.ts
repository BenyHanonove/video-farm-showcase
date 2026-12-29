/// <reference path="./.sst/platform/config.d.ts" />

// Channels microservice SST app (channels and their bibles)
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
    const { createChannelsAlarms, createChannelsLayers } = await import("@vf/channels/infra/layers.infrastructure");
    const { createChannelsInternal } = await import("@vf/channels/infra/internal.infrastructure");
    const { createChannelsApi, createChannelsJobs } = await import("@vf/channels/infra/api.infrastructure");
    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the channels permissions boundary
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
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-channels`;
        },
      };
    });

    // Discover core's shared API, event bus and alerts topic exclusively through SSM
    const param = async (name: string) => (await aws.ssm.getParameter({ name: `/vf/${stage}/${name}` })).value;
    const shared = {
      apiId: await param("api/id"),
      authorizerId: await param("api/authorizer-id"),
      executionArn: await param("api/execution-arn"),
    };
    const eventBusName = await param("events/bus-name");
    const eventBusArn = await param("events/bus-arn");
    const alertsTopicArn = await param("alerts/topic-arn");

    const { channel } = createChannelsTables(stage);
    const { domainFn, infraFn, appFn, apiFn } = createChannelsLayers(stage, accountId, channel, eventBusName, eventBusArn);
    const { internalFn } = createChannelsInternal(stage, channel);
    createChannelsApi(stage, apiFn, shared);
    createChannelsJobs(stage, apiFn, eventBusName);
    createChannelsAlarms(
      stage,
      { Domain: domainFn, Infrastructure: infraFn, Application: appFn, Api: apiFn, Internal: internalFn },
      alertsTopicArn,
    );

    return { channelTableName: channel.name };
  },
});
