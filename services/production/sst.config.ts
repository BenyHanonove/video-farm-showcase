/// <reference path="./.sst/platform/config.d.ts" />

// Production microservice SST app (build workflow without EC2 render fleet yet)
export default $config({
  app(input) {
    return {
      name: "vf-production",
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
    const { buildStateMachineArn } = await import("@vf/shared");
    const { createProductionTables } = await import("@vf/production/infra/tables.infrastructure");
    const { createOpsLambdaAlarm, createProductionLayers } = await import("@vf/production/infra/layers.infrastructure");
    const { createBuildWorkflow } = await import("@vf/production/infra/workflow.infrastructure");
    const {
      attachFleetReaperSchedule,
      attachFleetScalerSchedule,
      createRenderFleetInfrastructure,
    } = await import("@vf/production/infra/render.infrastructure");
    const { createProductionApi } = await import("@vf/production/infra/api.infrastructure");

    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and CI permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Production/, "").toLowerCase();
      args.name ??= isLive ? `vf-production-${layer}` : `vf-dev-production-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-ci-permissions-boundary`;
        },
      };
    });
    const region = (await aws.getRegion({})).region;
    const param = async (name: string) => (await aws.ssm.getParameter({ name })).value;

    const userPoolId = await param(`/vf/${stage}/cognito/user-pool-id`);
    const clientId = await param(`/vf/${stage}/cognito/client-id`);
    const eventBusName = await param(`/vf/${stage}/events/bus-name`);
    const eventBusArn = await param(`/vf/${stage}/events/bus-arn`);
    const assetsBucket = await param(`/vf/${stage}/assets/bucket`);
    const channelTableName = await param(`/vf/${stage}/channels/tables/channel/name`);
    const channelTableArn = await param(`/vf/${stage}/channels/tables/channel/arn`);
    const modelTableName = await param(`/vf/${stage}/channels/tables/model-setting/name`);
    const modelTableArn = await param(`/vf/${stage}/channels/tables/model-setting/arn`);
    const modelCatalogTableName = await param(`/vf/${stage}/channels/tables/model-catalog/name`);
    const modelCatalogTableArn = await param(`/vf/${stage}/channels/tables/model-catalog/arn`);
    const userSettingsTableName = await param(`/vf/${stage}/channels/tables/user-settings/name`);
    const userSettingsTableArn = await param(`/vf/${stage}/channels/tables/user-settings/arn`);
    const pitchTableName = await param(`/vf/${stage}/pitches/tables/pitch/name`);
    const pitchTableArn = await param(`/vf/${stage}/pitches/tables/pitch/arn`);
    const alertsTopicArn = await param(`/vf/${stage}/alerts/topic-arn`);

    const { videoTable } = createProductionTables(stage, isLive);
    const stateMachineArn = buildStateMachineArn(
      region,
      accountId,
      isLive ? "vf-build-video" : "vf-dev-build-video",
    );
    const { dlqHandler, renderJobTable, renderQueue, workerRole, launchTemplate, renderResources } =
      createRenderFleetInfrastructure(
        stage,
        isLive,
        assetsBucket,
        stateMachineArn,
        alertsTopicArn,
      );
    const { apiFn } = createProductionLayers(
      stage,
      videoTable,
      {
        channelTableName,
        channelTableArn,
        modelTableName,
        modelTableArn,
        modelCatalogTableName,
        modelCatalogTableArn,
        userSettingsTableName,
        userSettingsTableArn,
        pitchTableName,
        pitchTableArn,
        assetsBucket,
        eventBusName,
        eventBusArn,
      },
      renderResources,
      alertsTopicArn,
    );
    const reconcilerFn = new sst.aws.Function("BuildReconciler", {
      handler: "infrastructure/jobs/reconciler.job.handler",
      timeout: "60 seconds",
      memory: "256 MB",
      environment: {
        VIDEO_TABLE_NAME: videoTable.name,
      },
      permissions: [
        {
          actions: ["dynamodb:Scan", "dynamodb:Query", "dynamodb:UpdateItem"],
          resources: [videoTable.arn],
        },
        {
          actions: ["states:DescribeExecution"],
          resources: [`arn:aws:states:${region}:${accountId}:execution:${isLive ? "vf-build-video" : "vf-dev-build-video"}:*`],
        },
      ],
    });
    createOpsLambdaAlarm(stage, "build-reconciler", "BuildReconciler", reconcilerFn, alertsTopicArn);
    createOpsLambdaAlarm(stage, "render-dlq-handler", "RenderDlqHandler", dlqHandler, alertsTopicArn);
    const { stateMachine } = createBuildWorkflow(stage, apiFn, reconcilerFn, renderQueue, alertsTopicArn);
    const reaperFn = new sst.aws.Function("FleetReaper", {
      handler: "infrastructure/jobs/fleetReaper.job.handler",
      timeout: "60 seconds",
      memory: "256 MB",
      environment: {
        RENDER_QUEUE_URL: renderQueue.url,
        RENDER_JOB_TABLE_NAME: renderJobTable.name,
        STAGE: stage,
      },
      permissions: [
        {
          actions: ["ec2:DescribeInstances"],
          resources: ["*"],
        },
        {
          actions: ["ec2:TerminateInstances"],
          resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
          conditions: [
            {
              test: "StringEquals",
              variable: "ec2:ResourceTag/vf:role",
              values: ["render-worker"],
            },
            {
              test: "StringEquals",
              variable: "ec2:ResourceTag/vf:stage",
              values: [stage],
            },
          ],
        },
        {
          actions: ["sqs:GetQueueAttributes"],
          resources: [renderQueue.arn],
        },
        {
          actions: ["dynamodb:Scan"],
          resources: [renderJobTable.arn],
        },
      ],
    });
    createOpsLambdaAlarm(stage, "fleet-reaper", "FleetReaper", reaperFn, alertsTopicArn);
    attachFleetReaperSchedule(stage, reaperFn);
    const scalerFn = new sst.aws.Function("FleetScaler", {
      handler: "infrastructure/jobs/fleetScaler.job.handler",
      timeout: "60 seconds",
      memory: "256 MB",
      environment: {
        RENDER_QUEUE_URL: renderQueue.url,
        LAUNCH_TEMPLATE_ID: launchTemplate.id,
        MAX_RENDER_INSTANCES: "2",
        STAGE: stage,
      },
      permissions: [
        {
          actions: ["sqs:GetQueueAttributes"],
          resources: [renderQueue.arn],
        },
        {
          actions: ["ec2:DescribeInstances"],
          resources: ["*"],
        },
        {
          actions: ["ec2:RunInstances"],
          resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
          conditions: [
            {
              test: "StringEquals",
              variable: "ec2:InstanceType",
              values: ["c7g.xlarge", "c7g.2xlarge"],
            },
            {
              test: "StringEquals",
              variable: "aws:RequestTag/vf:stage",
              values: [stage],
            },
            {
              test: "StringEquals",
              variable: "aws:RequestTag/vf:role",
              values: ["render-worker"],
            },
          ],
        },
        {
          actions: ["ec2:RunInstances"],
          resources: [
            launchTemplate.arn,
            `arn:aws:ec2:${region}:${accountId}:subnet/*`,
            `arn:aws:ec2:${region}:${accountId}:network-interface/*`,
            `arn:aws:ec2:${region}:${accountId}:security-group/*`,
            `arn:aws:ec2:${region}:${accountId}:volume/*`,
            `arn:aws:ec2:${region}:${accountId}:spot-instances-request/*`,
            `arn:aws:ec2:${region}::image/*`,
          ],
        },
        {
          actions: ["ec2:CreateTags"],
          resources: [
            `arn:aws:ec2:${region}:${accountId}:instance/*`,
            `arn:aws:ec2:${region}:${accountId}:volume/*`,
          ],
          conditions: [
            {
              test: "StringEquals",
              variable: "ec2:CreateAction",
              values: ["RunInstances"],
            },
          ],
        },
        {
          actions: ["iam:PassRole"],
          resources: [workerRole.arn],
          conditions: [
            {
              test: "StringEquals",
              variable: "iam:PassedToService",
              values: ["ec2.amazonaws.com"],
            },
          ],
        },
        {
          actions: ["ssm:GetParameter"],
          resources: [
            `arn:aws:ssm:${region}:${accountId}:parameter/vf/${stage}/production/render-ami-id`,
            `arn:aws:ssm:${region}:${accountId}:parameter/vf/${stage}/render/*`,
          ],
        },
        {
          actions: ["cloudwatch:GetMetricStatistics"],
          resources: ["*"],
        },
        {
          actions: ["cloudwatch:PutMetricData"],
          resources: ["*"],
          conditions: [
            {
              test: "StringEquals",
              variable: "cloudwatch:namespace",
              values: ["VideoFarm/Render"],
            },
          ],
        },
      ],
    });
    createOpsLambdaAlarm(stage, "fleet-scaler", "FleetScaler", scalerFn, alertsTopicArn);
    attachFleetScalerSchedule(stage, scalerFn);
    const { api } = createProductionApi(stage, apiFn, userPoolId, clientId, eventBusName);

    return {
      apiUrl: api.apiEndpoint,
      videoTableName: videoTable.name,
      renderJobTableName: renderJobTable.name,
      renderQueueUrl: renderQueue.url,
      stateMachineArn: stateMachine.arn,
    };
  },
});
