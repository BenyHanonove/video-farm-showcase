// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared config loader and stage type
import { loadConfig, type Stage } from "@vf/shared";

// Provision shared vf-alerts SNS topic, ALERT_EMAIL subscription (required on live), and SSM param
export function createAlarmsInfrastructure(stage: Stage) {
  // Require ALERT_EMAIL on live so alert topics never deploy with zero subscribers
  const { ALERT_EMAIL } = loadConfig(process.env, {
    ALERT_EMAIL: { required: stage === "live" },
  });
  const alertEmail = ALERT_EMAIL.trim();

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
