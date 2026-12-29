/// <reference path="./.sst/platform/config.d.ts" />

// Ai microservice SST app (model catalog and selection, channel overrides and prompts)
export default $config({
  app(input) {
    return {
      name: "vf-ai",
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
    const { createAiTables } = await import("@vf/ai/infra/tables.infrastructure");
    const { createAiAlarms, createAiLayers } = await import("@vf/ai/infra/layers.infrastructure");
    const { createAiInternal } = await import("@vf/ai/infra/internal.infrastructure");
    const { createAiApi } = await import("@vf/ai/infra/api.infrastructure");
    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the ai permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const fn = name.replace(/^Ai/, "").toLowerCase();
      args.name ??= isLive ? `vf-ai-${fn}` : `vf-dev-ai-${fn}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-ai`;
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

    const tables = createAiTables(stage);
    const { domainFn, infraFn, appFn, apiFn } = createAiLayers(stage, accountId, tables);
    const { internalFn } = createAiInternal(stage, accountId, tables);
    createAiApi(stage, apiFn, shared);
    createAiAlarms(
      stage,
      { Domain: domainFn, Infrastructure: infraFn, Application: appFn, Api: apiFn, Internal: internalFn },
      alertsTopicArn,
    );

    return { selectionTableName: tables.selection.name };
  },
});
