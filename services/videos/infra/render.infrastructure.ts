// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type, ARN builders, and worker userData builder
import { buildDynamoTableArn, type Stage } from "@vf/shared";
import { buildUserData } from "@vf/videos/infra/renderUserData.infrastructure";

/** Resolved render fleet outputs consumed by production layers and workflow wiring. */
export interface RenderResources {
  queueUrl: Output<string> | string;
  queueArn: Output<string> | string;
  dlqArn: Output<string> | string;
  jobTableName: Output<string> | string;
  jobTableArn?: Output<string> | string;
  stateMachineArn: Output<string> | string;
}

// Build the least-privilege IAM policy document for EC2 render workers
export function buildWorkerPolicy(
  bucket: string,
  queueArn: string,
  jobTableArn: string,
  videoTableArn: string,
) {
  return {
    Version: "2012-10-17" as const,
    Statement: [
      {
        Effect: "Allow" as const,
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/work/*`, `arn:aws:s3:::${bucket}/worker/*`, `arn:aws:s3:::${bucket}/music/*`],
      },
      {
        // Background music: only the music folder may be listed
        Effect: "Allow" as const,
        Action: ["s3:ListBucket"],
        Resource: `arn:aws:s3:::${bucket}`,
        Condition: { StringEquals: { "s3:prefix": "music/" } },
      },
      {
        Effect: "Allow" as const,
        Action: ["s3:PutObject", "s3:AbortMultipartUpload"],
        Resource: `arn:aws:s3:::${bucket}/videos/*/*/render/*`,
      },
      {
        Effect: "Allow" as const,
        Action: ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"],
        Resource: queueArn,
      },
      {
        Effect: "Allow" as const,
        Action: ["dynamodb:GetItem", "dynamodb:UpdateItem"],
        Resource: jobTableArn,
      },
      {
        Effect: "Allow" as const,
        Action: ["dynamodb:GetItem"],
        Resource: videoTableArn,
      },
      {
        Effect: "Allow" as const,
        Action: ["states:SendTaskSuccess", "states:SendTaskFailure", "states:SendTaskHeartbeat"],
        // Safe whether or not Step Functions supports resource-level scoping; verified by verify:fleet-iam
        Resource: "*",
      },
    ],
  };
}

// Provision RenderJob table, SQS queue + DLQ, worker IAM profile, launch template, alarms, and SSM config
export function createRenderFleetInfrastructure(
  stage: Stage,
  isLive: boolean,
  assetsBucket: string,
  stateMachineArn: Output<string> | string,
  alertsTopicArn?: Output<string> | string,
  videoTableArn?: Output<string> | string,
) {
  const renderJobTable = new aws.dynamodb.Table("RenderJobTable", {
    name: isLive ? "VF-RenderJob" : "VF-Dev-RenderJob",
    billingMode: "PAY_PER_REQUEST",
    hashKey: "id",
    attributes: [{ name: "id", type: "S" }],
    ttl: { attributeName: "expiresAt", enabled: true },
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // SQS DLQ + render queue (3 receives before DLQ)
  const dlq = new aws.sqs.Queue("RenderDlq", {
    name: `vf-${stage}-render-dlq`,
    messageRetentionSeconds: 1209600,
  });

  const renderQueue = new aws.sqs.Queue("RenderQueue", {
    name: `vf-${stage}-render`,
    visibilityTimeoutSeconds: 900,
    receiveWaitTimeSeconds: 20,
    redrivePolicy: dlq.arn.apply((arn) =>
      JSON.stringify({ deadLetterTargetArn: arn, maxReceiveCount: 5 }),
    ),
  });

  // Least-privilege IAM role for EC2 render workers (no OpenRouter/Google credentials)
  const caller = aws.getCallerIdentityOutput({});
  const workerRole = new aws.iam.Role("RenderWorkerRole", {
    name: `vf-${stage}-render-worker-role`,
    permissionsBoundary: caller.accountId.apply(
      (id) => `arn:aws:iam::${id}:policy/vf-boundary-videos`,
    ),
    assumeRolePolicy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Service: "ec2.amazonaws.com" },
          Action: "sts:AssumeRole",
        },
      ],
    }),
  });

  const region = aws.getRegionOutput().region;
  const resolvedVideoTableArn =
    videoTableArn ??
    $util
      .all([region, caller.accountId])
      .apply(([r, a]) => buildDynamoTableArn(r, a, isLive ? "VF-Videos-Video" : "VF-Dev-Videos-Video"));

  new aws.iam.RolePolicy("RenderWorkerPolicy", {
    role: workerRole.id,
    policy: $util
      .all([renderQueue.arn, renderJobTable.arn, resolvedVideoTableArn])
      .apply(([queueArn, jobTableArn, vTableArn]) =>
        JSON.stringify(buildWorkerPolicy(assetsBucket, queueArn, jobTableArn, vTableArn)),
      ),
  });

  const workerProfile = new aws.iam.InstanceProfile("RenderWorkerProfile", {
    name: `vf-${stage}-render-worker-profile`,
    role: workerRole.name,
  });

  // SSM parameter holding the built worker AMI ID (initialized to "unconfigured" so safe launch refuses until built)
  const renderAmiParamName = `/vf/${stage}/videos/render-ami-id`;
  new aws.ssm.Parameter(
    `Ssm${renderAmiParamName.replace(/[^a-zA-Z0-9]/g, "")}`,
    { name: renderAmiParamName, type: "String", value: "unconfigured", overwrite: true },
    { ignoreChanges: ["value"] },
  );

  // Egress-only security group in the default VPC (no ingress; public IP required since default VPC has no NAT)
  const defaultVpc = aws.ec2.getVpcOutput({ default: true });
  const workerSecurityGroup = new aws.ec2.SecurityGroup("RenderWorkerSecurityGroup", {
    name: `vf-${stage}-render-worker`,
    description: "Egress-only security group for EC2 render workers",
    vpcId: defaultVpc.id,
    egress: [
      { protocol: "tcp", fromPort: 443, toPort: 443, cidrBlocks: ["0.0.0.0/0"] },
      { protocol: "udp", fromPort: 53, toPort: 53, cidrBlocks: ["0.0.0.0/0"] },
      { protocol: "tcp", fromPort: 53, toPort: 53, cidrBlocks: ["0.0.0.0/0"] },
      { protocol: "udp", fromPort: 123, toPort: 123, cidrBlocks: ["0.0.0.0/0"] },
    ],
    tags: {
      "vf:role": "render-worker",
      "vf:stage": stage,
    },
  });

  const videoTableName = isLive ? "VF-Videos-Video" : "VF-Dev-Videos-Video";
  const workerUserData = $util
    .all([region, renderQueue.url, renderJobTable.name])
    .apply(([r, qUrl, jTable]) =>
      Buffer.from(
        buildUserData({
          stage,
          region: r,
          queueUrl: qUrl,
          bucket: assetsBucket,
          jobTable: jTable,
          videoTable: videoTableName,
        }),
        "utf8",
      ).toString("base64"),
    );

  // EC2 LaunchTemplate without imageId so initial pre-AMI deploys succeed; the render machine lambda supplies ImageId from SSM
  const launchTemplate = new aws.ec2.LaunchTemplate("RenderWorkerLaunchTemplate", {
    name: `vf-${stage}-render-worker`,
    updateDefaultVersion: true,
    instanceType: "c7g.xlarge",
    iamInstanceProfile: { arn: workerProfile.arn },
    instanceInitiatedShutdownBehavior: "stop",
    userData: workerUserData,
    networkInterfaces: [
      {
        associatePublicIpAddress: "true",
        deleteOnTermination: "true",
        securityGroups: [workerSecurityGroup.id],
      },
    ],
    blockDeviceMappings: [
      {
        deviceName: "/dev/xvda",
        ebs: {
          volumeSize: 30,
          volumeType: "gp3",
          encrypted: "true",
          deleteOnTermination: "true",
        },
      },
    ],
    metadataOptions: {
      httpEndpoint: "enabled",
      httpTokens: "required",
      httpPutResponseHopLimit: 1,
    },
    tagSpecifications: [
      {
        resourceType: "instance",
        tags: {
          "vf:role": "render-worker",
          "vf:stage": stage,
        },
      },
    ],
  });

  // CloudWatch alarm if any render job sits in queue > 30 minutes
  new aws.cloudwatch.MetricAlarm("RenderQueueAgeAlarm", {
    name: `vf-${stage}-render-stuck`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "ApproximateAgeOfOldestMessage",
    namespace: "AWS/SQS",
    period: 300,
    statistic: "Maximum",
    threshold: 1800,
    dimensions: { QueueName: renderQueue.name },
    alarmDescription: "Render queue message older than 30 minutes",
    ...(alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {}),
  });

  // CloudWatch alarm if any render message lands in the DLQ
  new aws.cloudwatch.MetricAlarm("RenderDlqAlarm", {
    name: `vf-${stage}-render-dlq-visible`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "ApproximateNumberOfMessagesVisible",
    namespace: "AWS/SQS",
    period: 60,
    statistic: "Maximum",
    threshold: 0,
    dimensions: { QueueName: dlq.name },
    alarmDescription: "One or more render messages landed in the DLQ",
    ...(alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {}),
  });

  // Lambda consumer that marks dead-lettered render jobs failed and fails their SFN task token
  const dlqHandler = new sst.aws.Function("RenderDlqHandler", {
    handler: "infrastructure/dlq/dlq.handler.handler",
    timeout: "30 seconds",
    memory: "256 MB",
    environment: {
      RENDER_JOB_TABLE_NAME: renderJobTable.name,
    },
    permissions: [
      {
        actions: ["dynamodb:UpdateItem"],
        resources: [renderJobTable.arn],
      },
      {
        actions: ["states:SendTaskFailure"],
        resources: [stateMachineArn],
      },
      {
        actions: ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
        resources: [dlq.arn],
      },
    ],
  });

  new aws.lambda.EventSourceMapping("RenderDlqMapping", {
    eventSourceArn: dlq.arn,
    functionName: dlqHandler.arn,
    batchSize: 1,
  });

  // Publish render fleet configuration parameters to SSM
  const ssmParams: Array<[string, string, boolean]> = [
    [`/vf/${stage}/render/max-instances`, "1", true],
    [`/vf/${stage}/render/instance-type`, "c7g.xlarge", true],
  ];

  new aws.ssm.Parameter("SsmRenderJobTableName", {
    name: `/vf/${stage}/videos/tables/render-job/name`,
    type: "String",
    value: renderJobTable.name,
    overwrite: true,
  });
  new aws.ssm.Parameter("SsmRenderQueueUrl", {
    name: `/vf/${stage}/videos/render-queue-url`,
    type: "String",
    value: renderQueue.url,
    overwrite: true,
  });

  for (const [name, value, ignore] of ssmParams) {
    const id = `Ssm${name.replace(/[^a-zA-Z0-9]/g, "")}`;
    new aws.ssm.Parameter(
      id,
      { name, type: "String", value, overwrite: true },
      ignore ? { ignoreChanges: ["value"] } : undefined,
    );
  }

  const renderResources: RenderResources = {
    queueUrl: renderQueue.url,
    queueArn: renderQueue.arn,
    dlqArn: dlq.arn,
    jobTableName: renderJobTable.name,
    jobTableArn: renderJobTable.arn,
    stateMachineArn,
  };

  return { dlqHandler, renderJobTable, renderQueue, dlq, workerRole, workerProfile, launchTemplate, renderResources };
}

// Structural reference for SST Function ARN so this module avoids ambient sst globals
type FunctionArn = aws.lambda.Permission["function"];

// Invoke the render machine lambda whenever an instance stops (it ignores instances that are not its own)
export function attachRenderMachineStoppedRule(
  stage: Stage,
  machineFn: { arn: FunctionArn },
) {
  const rule = new aws.cloudwatch.EventRule("RenderMachineStoppedRule", {
    name: `vf-${stage}-render-machine-stopped`,
    eventPattern: JSON.stringify({
      source: ["aws.ec2"],
      "detail-type": ["EC2 Instance State-change Notification"],
      detail: { state: ["stopped"] },
    }),
  });

  new aws.cloudwatch.EventTarget("RenderMachineStoppedTarget", {
    rule: rule.name,
    arn: machineFn.arn,
  });

  new aws.lambda.Permission("RenderMachineStoppedPermission", {
    action: "lambda:InvokeFunction",
    function: machineFn.arn,
    principal: "events.amazonaws.com",
    sourceArn: rule.arn,
  });

  return { rule };
}
