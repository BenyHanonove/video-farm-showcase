/// <reference path="./.sst/platform/config.d.ts" />

// YouTube microservice SST app (OAuth link, sync, metrics, summary)
export default $config({
  app(input) {
    return {
      name: "vf-youtube",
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
    const { createYoutubeTables } = await import("@vf/youtube/infra/tables.infrastructure");
    const { createYoutubeLayers } = await import("@vf/youtube/infra/layers.infrastructure");
    const { createYoutubeApi } = await import("@vf/youtube/infra/api.infrastructure");

    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the youtube permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Youtube/, "").toLowerCase();
      args.name ??= isLive ? `vf-youtube-${layer}` : `vf-dev-youtube-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-youtube`;
        },
      };
    });

    // Discover core's shared API, event bus, and alerts topic exclusively through SSM
    const param = async (name: string) => (await aws.ssm.getParameter({ name: `/vf/${stage}/${name}` })).value;
    const shared = {
      apiId: await param("api/id"),
      authorizerId: await param("api/authorizer-id"),
      executionArn: await param("api/execution-arn"),
    };
    const sharedApiUrl = await param("api/url");
    const eventBusName = await param("events/bus-name");
    const eventBusArn = await param("events/bus-arn");
    const alertsTopicArn = await param("alerts/topic-arn");

    const tables = createYoutubeTables(stage, isLive);
    const { apiFn } = createYoutubeLayers(
      stage,
      accountId,
      tables,
      {
        eventBusName,
        eventBusArn,
        sharedApiUrl,
      },
      alertsTopicArn,
    );
    createYoutubeApi(stage, apiFn, shared);

    return {
      youtubeLinkTableName: tables.youtubeLinkTable.name,
    };
  },
});
