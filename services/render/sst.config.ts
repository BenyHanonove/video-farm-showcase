/// <reference path="./.sst/platform/config.d.ts" />

// Render microservice SST app (single render machine, worker queue, and Render-Job table)
export default $config({
  app(input) {
    return {
      name: "vf-render",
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
    const { createServiceAssetsBucket } = await import("@vf/runtime/infra/index");
    const { createRenderTables } = await import("@vf/render/infra/tables.infrastructure");
    const { attachRenderMachineStoppedRule, createRenderFleetInfrastructure } = await import(
      "@vf/render/infra/render.infrastructure"
    );
    const { createRenderApi } = await import("@vf/render/infra/api.infrastructure");

    const accountId = (await aws.getCallerIdentity({})).accountId;
    const region = (await aws.getRegion({})).region;
    const param = async (name: string) => (await aws.ssm.getParameter({ name })).value;

    const apiId = await param(`/vf/${stage}/api/id`);
    const authorizerId = await param(`/vf/${stage}/api/authorizer-id`);
    const executionArn = await param(`/vf/${stage}/api/execution-arn`);
    const alertsTopicArn = await param(`/vf/${stage}/alerts/topic-arn`);

    // Apply standard Node 24, arm64, log retention, naming, and render permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Render/, "").toLowerCase();
      args.name ??= isLive ? `vf-render-${layer}` : `vf-dev-render-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-render`;
        },
      };
    });

    // Own render assets bucket: holds worker/ bundle and music/ tracks
    const { bucket: assetsBucketResource } = createServiceAssetsBucket(stage, isLive, accountId, "render", []);
    const renderBucket = `vf-${stage}-render-assets-${accountId}`;

    const { renderJobTable } = createRenderTables(stage, isLive);
    const stateMachineArn = buildStateMachineArn(
      region,
      accountId,
      isLive ? "vf-build-video" : "vf-dev-build-video",
    );

    const { dlqHandler, renderQueue, workerRole, launchTemplate } = createRenderFleetInfrastructure(
      stage,
      accountId,
      renderBucket,
      renderJobTable,
      stateMachineArn,
      alertsTopicArn,
    );

    const domainFn = new sst.aws.Function("RenderDomain", {
      handler: "domain/domain.handler.handler",
      timeout: "10 seconds",
      memory: "256 MB",
    });

    const infraFn = new sst.aws.Function("RenderInfrastructure", {
      handler: "infrastructure/index.handler",
      timeout: "30 seconds",
      memory: "256 MB",
      environment: {
        RENDER_JOB_TABLE_NAME: renderJobTable.name,
        RENDER_QUEUE_URL: renderQueue.url,
        STAGE: stage,
      },
      permissions: [
        {
          actions: ["dynamodb:Scan"],
          resources: [renderJobTable.arn],
        },
        {
          actions: ["sqs:GetQueueAttributes"],
          resources: [renderQueue.arn],
        },
      ],
    });

    const appFn = new sst.aws.Function("RenderApplication", {
      handler: "application/index.handler",
      timeout: "30 seconds",
      memory: "256 MB",
      environment: {
        INFRASTRUCTURE_ARN: infraFn.arn,
        DOMAIN_ARN: domainFn.arn,
      },
      permissions: [
        {
          actions: ["lambda:InvokeFunction"],
          resources: [infraFn.arn, domainFn.arn],
        },
      ],
    });

    const apiFn = new sst.aws.Function("RenderApi", {
      handler: "api/index.handler",
      timeout: "30 seconds",
      memory: "256 MB",
      environment: {
        APPLICATION_ARN: appFn.arn,
        STAGE: stage,
      },
      permissions: [
        {
          actions: ["lambda:InvokeFunction"],
          resources: [appFn.arn],
        },
      ],
    });

    // Handles EC2 "stopped" events to restart the machine if jobs remain in the queue
    const renderMachineFn = new sst.aws.Function("RenderMachine", {
      handler: "infrastructure/jobs/renderMachine.job.handler",
      timeout: "60 seconds",
      memory: "256 MB",
      environment: {
        RENDER_QUEUE_URL: renderQueue.url,
        LAUNCH_TEMPLATE_ID: launchTemplate.id,
        LAUNCH_TEMPLATE_VERSION: launchTemplate.latestVersion.apply(String),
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
            { test: "StringEquals", variable: "ec2:InstanceType", values: ["c7g.xlarge", "c7g.2xlarge"] },
            { test: "StringEquals", variable: "aws:RequestTag/vf:stage", values: [stage] },
            { test: "StringEquals", variable: "aws:RequestTag/vf:role", values: ["render-worker"] },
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
            `arn:aws:ec2:${region}::image/*`,
          ],
        },
        {
          actions: ["ec2:CreateTags"],
          resources: [
            `arn:aws:ec2:${region}:${accountId}:instance/*`,
            `arn:aws:ec2:${region}:${accountId}:volume/*`,
          ],
          conditions: [{ test: "StringEquals", variable: "ec2:CreateAction", values: ["RunInstances"] }],
        },
        {
          actions: ["ec2:StartInstances", "ec2:TerminateInstances", "ec2:CreateTags"],
          resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
          conditions: [
            { test: "StringEquals", variable: "ec2:ResourceTag/vf:role", values: ["render-worker"] },
            { test: "StringEquals", variable: "ec2:ResourceTag/vf:stage", values: [stage] },
          ],
        },
        {
          actions: ["iam:PassRole"],
          resources: [workerRole.arn],
          conditions: [{ test: "StringEquals", variable: "iam:PassedToService", values: ["ec2.amazonaws.com"] }],
        },
        {
          actions: ["ssm:GetParameter"],
          resources: [`arn:aws:ssm:${region}:${accountId}:parameter/vf/${stage}/render/*`],
        },
      ],
    });
    attachRenderMachineStoppedRule(stage, renderMachineFn);

    // Invoked only by the videos state machine (waitForTaskToken)
    const renderRequestFn = new sst.aws.Function("RenderRequest", {
      handler: "request/request.handler.handler",
      timeout: "90 seconds",
      memory: "256 MB",
      environment: {
        RENDER_JOB_TABLE_NAME: renderJobTable.name,
        RENDER_QUEUE_URL: renderQueue.url,
        LAUNCH_TEMPLATE_ID: launchTemplate.id,
        LAUNCH_TEMPLATE_VERSION: launchTemplate.latestVersion.apply(String),
        STAGE: stage,
      },
      permissions: [
        {
          actions: ["dynamodb:PutItem"],
          resources: [renderJobTable.arn],
        },
        {
          actions: ["sqs:SendMessage", "sqs:GetQueueAttributes"],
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
            { test: "StringEquals", variable: "ec2:InstanceType", values: ["c7g.xlarge", "c7g.2xlarge"] },
            { test: "StringEquals", variable: "aws:RequestTag/vf:stage", values: [stage] },
            { test: "StringEquals", variable: "aws:RequestTag/vf:role", values: ["render-worker"] },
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
            `arn:aws:ec2:${region}::image/*`,
          ],
        },
        {
          actions: ["ec2:CreateTags"],
          resources: [
            `arn:aws:ec2:${region}:${accountId}:instance/*`,
            `arn:aws:ec2:${region}:${accountId}:volume/*`,
          ],
          conditions: [{ test: "StringEquals", variable: "ec2:CreateAction", values: ["RunInstances"] }],
        },
        {
          actions: ["ec2:StartInstances", "ec2:TerminateInstances", "ec2:CreateTags"],
          resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
          conditions: [
            { test: "StringEquals", variable: "ec2:ResourceTag/vf:role", values: ["render-worker"] },
            { test: "StringEquals", variable: "ec2:ResourceTag/vf:stage", values: [stage] },
          ],
        },
        {
          actions: ["iam:PassRole"],
          resources: [workerRole.arn],
          conditions: [{ test: "StringEquals", variable: "iam:PassedToService", values: ["ec2.amazonaws.com"] }],
        },
        {
          actions: ["ssm:GetParameter"],
          resources: [`arn:aws:ssm:${region}:${accountId}:parameter/vf/${stage}/render/*`],
        },
      ],
    });

    // CloudWatch alarms for render Lambdas
    const alarmFns = [
      ["Domain", domainFn],
      ["Infrastructure", infraFn],
      ["Application", appFn],
      ["Api", apiFn],
      ["Machine", renderMachineFn],
      ["Request", renderRequestFn],
      ["DlqHandler", dlqHandler],
    ] as const;
    for (const [label, fn] of alarmFns) {
      new aws.cloudwatch.MetricAlarm(`Render${label}ErrorsAlarm`, {
        name: `vf-${stage}-render-${label.toLowerCase()}-errors`,
        comparisonOperator: "GreaterThanThreshold",
        evaluationPeriods: 1,
        metricName: "Errors",
        namespace: "AWS/Lambda",
        period: 60,
        statistic: "Sum",
        threshold: 0,
        treatMissingData: "notBreaching",
        dimensions: { FunctionName: fn.name },
        alarmDescription: `Render ${label} Lambda errors > 0`,
        alarmActions: [alertsTopicArn],
      });
    }

    createRenderApi(stage, apiFn, { apiId, authorizerId, executionArn });

    return {
      assetsBucket: assetsBucketResource.bucket,
      renderJobTableName: renderJobTable.name,
      renderQueueUrl: renderQueue.url,
    };
  },
});
