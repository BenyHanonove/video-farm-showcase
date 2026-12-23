// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared config loader and stage type
import { EnvKey, loadConfig, type Stage } from "@vf/shared";

// Core budget settings and SNS topic policy builders
import {
  buildBudgetNotifications,
  buildTopicPolicy,
  parseBudgetLimit,
} from "@vf/core/infra/budgetSettings.infrastructure";

// Provision monthly AWS Budget alarm, SNS alert topic (ALERT_EMAIL required on live), and SSM threshold param
export function createBudgetInfrastructure(stage: Stage, isLive: boolean, accountId: string) {
  // Require ALERT_EMAIL on live so budget alert topics never deploy with zero subscribers
  const { [EnvKey.AlertEmail]: ALERT_EMAIL, [EnvKey.BudgetMonthlyUsd]: BUDGET_MONTHLY_USD } = loadConfig(process.env, {
    [EnvKey.AlertEmail]: { required: stage === "live" },
    [EnvKey.BudgetMonthlyUsd]: { required: false },
  });
  const alertEmail = ALERT_EMAIL.trim();
  const limitAmount = parseBudgetLimit(BUDGET_MONTHLY_USD, isLive);

  // Mirror the deployed monthly spend ceiling in SSM (updated by redeploying with BUDGET_MONTHLY_USD)
  new aws.ssm.Parameter("SsmBudgetMonthlyUsd", {
    name: `/vf/${stage}/budget/monthly-usd`,
    type: "String",
    value: limitAmount,
    overwrite: true,
  });

  // Use an SNS topic so no personal email address is hardcoded in the repo
  const alertTopic = new aws.sns.Topic("BudgetAlertsTopic", {
    name: `vf-${stage}-budget-alerts`,
  });

  // Permit AWS Budgets service in this account to publish alerts to the SNS topic
  new aws.sns.TopicPolicy("BudgetAlertsTopicPolicy", {
    arn: alertTopic.arn,
    policy: alertTopic.arn.apply((arn) =>
      JSON.stringify(
        buildTopicPolicy({
          topicArn: arn,
          service: "budgets.amazonaws.com",
          accountId,
        }),
      ),
    ),
  });

  // Subscribe ALERT_EMAIL when configured via environment variable (matches vf-alerts topic)
  if (alertEmail) {
    new aws.sns.TopicSubscription("BudgetAlertsEmailSubscription", {
      topic: alertTopic.arn,
      protocol: "email",
      endpoint: alertEmail,
    });
  }

  // Alert at 50%, 80%, and 100% ACTUAL plus 100% FORECASTED monthly spend
  new aws.budgets.Budget("MonthlyBudget", {
    name: `vf-${stage}-monthly`,
    budgetType: "COST",
    limitAmount,
    limitUnit: "USD",
    timeUnit: "MONTHLY",
    notifications: alertTopic.arn.apply((arn) => buildBudgetNotifications(arn)),
  });

  return { alertTopic };
}
