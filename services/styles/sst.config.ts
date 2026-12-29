/// <reference path="./.sst/platform/config.d.ts" />

// Styles microservice SST app (the art style library)
export default $config({
  app(input) {
    return {
      name: "vf-styles",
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
    const { createStylesTables } = await import("@vf/styles/infra/tables.infrastructure");
    const { createStylesAlarms, createStylesLayers } = await import("@vf/styles/infra/layers.infrastructure");
    const { createStylesInternal } = await import("@vf/styles/infra/internal.infrastructure");
    const { createStylesApi } = await import("@vf/styles/infra/api.infrastructure");
    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the styles permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const fn = name.replace(/^Styles/, "").toLowerCase();
      args.name ??= isLive ? `vf-styles-${fn}` : `vf-dev-styles-${fn}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-styles`;
        },
      };
    });

    // Discover core's shared API and alerts topic exclusively through SSM
    const param = async (name: string) => (await aws.ssm.getParameter({ name: `/vf/${stage}/${name}` })).value;
    const shared = {
      apiId: await param("api/id"),
      authorizerId: await param("api/authorizer-id"),
      executionArn: await param("api/execution-arn"),
    };
    const alertsTopicArn = await param("alerts/topic-arn");

    const tables = createStylesTables(stage);
    const { infraFn, appFn, apiFn } = createStylesLayers(stage, accountId, tables.style);
    const { internalFn } = createStylesInternal(stage, tables.style);
    createStylesApi(stage, apiFn, shared);
    createStylesAlarms(
      stage,
      { Infrastructure: infraFn, Application: appFn, Api: apiFn, Internal: internalFn },
      alertsTopicArn,
    );

    return { styleTableName: tables.style.name };
  },
});
