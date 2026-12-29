// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared config loader and stage type
import { EnvKey, loadConfig, type Stage } from "@vf/shared";

// Core SNS topic policy builder
import { buildTopicPolicy } from "@vf/core/infra/budgetSettings.infrastructure";

// Provision shared vf-alerts SNS topic, ALERT_EMAIL subscription (required on live), and SSM param
export function createAlarmsInfrastructure(stage: Stage, accountId: string) {
  // Require ALERT_EMAIL on live so alert topics never deploy with zero subscribers
  const { [EnvKey.AlertEmail]: ALERT_EMAIL } = loadConfig(process.env, {
    [EnvKey.AlertEmail]: { required: stage === "live" },
  });
  const alertEmail = ALERT_EMAIL.trim();

  const alertsTopic = new aws.sns.Topic("AlertsTopic", {
    name: `vf-${stage}-alerts`,
  });

  // Permit CloudWatch alarms in this account to publish to the alerts topic
  new aws.sns.TopicPolicy("AlertsTopicPolicy", {
    arn: alertsTopic.arn,
    policy: alertsTopic.arn.apply((arn) =>
      JSON.stringify(
        buildTopicPolicy({
          topicArn: arn,
          service: "cloudwatch.amazonaws.com",
          accountId,
        }),
      ),
    ),
  });

  // Subscribe ALERT_EMAIL when configured via environment variable (never hardcoded)
  if (alertEmail) {
    new aws.sns.TopicSubscription("AlertsEmailSubscription", {
      topic: alertsTopic.arn,
      protocol: "email",
      endpoint: alertEmail,
    });
  }

  // Publish topic ARN to SSM so downstream services (videos, render, alarms) reuse it
  new aws.ssm.Parameter("SsmAlertsTopicArn", {
    name: `/vf/${stage}/alerts/topic-arn`,
    type: "String",
    value: alertsTopic.arn,
    overwrite: true,
  });

  return { alertsTopic };
}
