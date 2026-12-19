// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision shared vf-alerts SNS topic, optional ALERT_EMAIL subscription, and SSM param
export function createAlarmsInfrastructure(stage: Stage) {
  const alertsTopic = new aws.sns.Topic("AlertsTopic", {
    name: `vf-${stage}-alerts`,
  });

  // Permit CloudWatch alarms to publish to the alerts topic
  new aws.sns.TopicPolicy("AlertsTopicPolicy", {
    arn: alertsTopic.arn,
    policy: alertsTopic.arn.apply((arn) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "AllowCloudWatchAlarmsPublish",
            Effect: "Allow",
            Principal: { Service: "cloudwatch.amazonaws.com" },
            Action: "SNS:Publish",
            Resource: arn,
          },
        ],
      }),
    ),
  });

  // Subscribe ALERT_EMAIL when configured via environment variable (never hardcoded)
  const alertEmail = process.env.ALERT_EMAIL?.trim();
  if (alertEmail) {
    new aws.sns.TopicSubscription("AlertsEmailSubscription", {
      topic: alertsTopic.arn,
      protocol: "email",
      endpoint: alertEmail,
    });
  }

  // Publish topic ARN to SSM so downstream services (production, alarms) reuse it
  new aws.ssm.Parameter("SsmAlertsTopicArn", {
    name: `/vf/${stage}/alerts/topic-arn`,
    type: "String",
    value: alertsTopic.arn,
    overwrite: true,
  });

  return { alertsTopic };
}
