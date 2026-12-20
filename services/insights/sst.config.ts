/// <reference path="./.sst/platform/config.d.ts" />

// Insights microservice SST app (YouTube OAuth link, sync, metrics, summary)
export default $config({
  app(input) {
    return {
      name: "vf-insights",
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
    const { createInsightsTables } = await import("@vf/insights/infra/tables.infrastructure");
    const { createInsightsLayers } = await import("@vf/insights/infra/layers.infrastructure");
    const { createInsightsApi } = await import("@vf/insights/infra/api.infrastructure");

    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and CI permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Insights/, "").toLowerCase();
      args.name ??= isLive ? `vf-insights-${layer}` : `vf-dev-insights-${layer}`;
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
    const channelTableName = await param(`/vf/${stage}/channels/tables/channel/name`);
    const channelTableArn = await param(`/vf/${stage}/channels/tables/channel/arn`);
    const videoTableArn = await param(`/vf/${stage}/production/tables/video/arn`);
    const alertsTopicArn = await param(`/vf/${stage}/alerts/topic-arn`);

    const tables = createInsightsTables(stage, isLive);
    const { apiFn } = createInsightsLayers(
      stage,
      tables,
      {
        channelTableName,
        channelTableArn,
        videoTableArn,
        eventBusName,
        eventBusArn,
      },
      alertsTopicArn,
    );
    const { api } = createInsightsApi(stage, apiFn, userPoolId, clientId);

    return {
      apiUrl: api.apiEndpoint,
      youtubeLinkTableName: tables.youtubeLinkTable.name,
    };
  },
});
