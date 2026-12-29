// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and SSM ARN builder
import { buildSsmParameterArn, type Stage } from "@vf/shared";

// Provision the layer Lambdas with nested timeouts and least-privilege IAM (domain/ is schemas only, so it has no Lambda)
export function createAccountLayers(stage: Stage, accountId: string, settingsTable: aws.dynamodb.Table) {
  const region = aws.getRegionOutput().region;
  // User-owned secrets live outside /vf, so the CI deploy roles cannot read them
  const userSecretArns = ["openrouter-key", "google-drive", "google-drive-pending"].map((name) =>
    region.apply((r) => buildSsmParameterArn(r, accountId, `/vf-secrets/${stage}/users/*/${name}`)),
  );

  // Infrastructure adapter: settings table, user key and Drive link storage
  const infraFn = new sst.aws.Function("AccountInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "25 seconds",
    memory: "512 MB",
    environment: {
      ACCOUNT_SETTINGS_TABLE_NAME: settingsTable.name,
      STAGE: stage,
    },
    permissions: [
      { actions: ["dynamodb:GetItem", "dynamodb:UpdateItem"], resources: [settingsTable.arn] },
      { actions: ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"], resources: userSecretArns },
    ],
  });

  // Application orchestration: invokes only its own infrastructure Lambda
  const appFn = new sst.aws.Function("AccountApplication", {
    handler: "application/index.handler",
    timeout: "28 seconds",
    memory: "256 MB",
    environment: { INFRASTRUCTURE_ARN: infraFn.arn },
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [infraFn.arn] }],
  });

  // API entry point: invokes only its own application Lambda
  const apiFn = new sst.aws.Function("AccountApi", {
    handler: "api/index.handler",
    timeout: "30 seconds",
    memory: "256 MB",
    environment: { APPLICATION_ARN: appFn.arn, STAGE: stage },
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [appFn.arn] }],
  });

  return { infraFn, appFn, apiFn };
}

// CloudWatch Errors and Throttles alarms per function
export function createAccountAlarms(stage: Stage, functions: Record<string, sst.aws.Function>, alertsTopicArn: string) {
  for (const [label, fn] of Object.entries(functions)) {
    for (const metric of ["Errors", "Throttles"]) {
      new aws.cloudwatch.MetricAlarm(`Account${label}${metric}Alarm`, {
        name: `vf-${stage}-account-${label.toLowerCase()}-${metric.toLowerCase()}`,
        comparisonOperator: "GreaterThanThreshold",
        evaluationPeriods: 1,
        metricName: metric,
        namespace: "AWS/Lambda",
        period: 60,
        statistic: "Sum",
        threshold: 0,
        treatMissingData: "notBreaching",
        dimensions: { FunctionName: fn.name },
        alarmDescription: `Account ${label} Lambda ${metric.toLowerCase()} > 0`,
        alarmActions: [alertsTopicArn],
      });
    }
  }
}
