// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Shared config error and core budget/SNS builders under test
import { ConfigError } from "@vf/shared";
import {
  buildBudgetNotifications,
  buildTopicPolicy,
  parseBudgetLimit,
} from "@vf/core/infra/budgetSettings.infrastructure";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

describe("core budget limit parsing", () => {
  it("defaults to 150 on live and 20 on dev when unset or empty", () => {
    assert.equal(parseBudgetLimit(undefined, true), "150");
    assert.equal(parseBudgetLimit(undefined, false), "20");
    assert.equal(parseBudgetLimit("   ", true), "150");
    assert.equal(parseBudgetLimit("", false), "20");
  });

  it("accepts positive decimals up to 10000", () => {
    assert.equal(parseBudgetLimit("75.5", true), "75.5");
    assert.equal(parseBudgetLimit("1", false), "1");
    assert.equal(parseBudgetLimit("10000", true), "10000");
    assert.equal(parseBudgetLimit(" 42.25 ", false), "42.25");
  });

  it("rejects non-numeric, zero, negative, scientific notation, and over-cap values with ConfigError", () => {
    for (const bad of ["abc", "-5", "0", "0.0", "1e9", "10001", "10000.01", "NaN", "Infinity"]) {
      let caught: Error | undefined;
      try {
        parseBudgetLimit(bad, true);
      } catch (err: unknown) {
        if (err instanceof Error) caught = err;
      }
      assert.ok(
        caught instanceof ConfigError,
        `expected ConfigError for "${bad}", got ${String(caught)}`,
      );
      assert.deepEqual(caught.keys, ["BUDGET_MONTHLY_USD"]);
    }
  });
});

describe("core SNS topic policies", () => {
  it("scopes budgets.amazonaws.com publish policy with aws:SourceAccount and aws:SourceArn", () => {
    const topicArn = "arn:aws:sns:eu-west-1:111122223333:vf-live-budget-alerts";
    const doc = buildTopicPolicy({
      topicArn,
      service: "budgets.amazonaws.com",
      accountId: "111122223333",
    });

    assert.equal(doc.Version, "2012-10-17");
    assert.equal(doc.Statement.length, 1);

    const stmt = doc.Statement[0]!;
    assert.equal(stmt.Effect, "Allow");
    assert.deepEqual(stmt.Principal, { Service: "budgets.amazonaws.com" });
    assert.equal(stmt.Action, "SNS:Publish");
    assert.equal(stmt.Resource, topicArn);
    assert.equal(stmt.Condition.StringEquals["aws:SourceAccount"], "111122223333");
    assert.match(stmt.Condition.ArnLike["aws:SourceArn"], /^arn:aws:budgets::111122223333:/);
  });

  it("scopes cloudwatch.amazonaws.com publish policy with aws:SourceAccount and aws:SourceArn", () => {
    const topicArn = "arn:aws:sns:eu-west-1:111122223333:vf-live-alerts";
    const doc = buildTopicPolicy({
      topicArn,
      service: "cloudwatch.amazonaws.com",
      accountId: "111122223333",
    });

    assert.equal(doc.Version, "2012-10-17");
    assert.equal(doc.Statement.length, 1);

    const stmt = doc.Statement[0]!;
    assert.equal(stmt.Effect, "Allow");
    assert.deepEqual(stmt.Principal, { Service: "cloudwatch.amazonaws.com" });
    assert.equal(stmt.Action, "SNS:Publish");
    assert.equal(stmt.Resource, topicArn);
    assert.equal(stmt.Condition.StringEquals["aws:SourceAccount"], "111122223333");
    assert.match(stmt.Condition.ArnLike["aws:SourceArn"], /^arn:aws:cloudwatch:\*:111122223333:/);
  });
});

describe("core budget notifications and infra wiring", () => {
  it("builds 4 notifications: ACTUAL at 50/80/100 and FORECASTED at 100", () => {
    const topicArn = "arn:aws:sns:eu-west-1:111122223333:vf-live-budget-alerts";
    const notifications = buildBudgetNotifications(topicArn);

    assert.equal(notifications.length, 4);
    const actual = notifications.filter((n) => n.notificationType === "ACTUAL");
    const forecasted = notifications.filter((n) => n.notificationType === "FORECASTED");

    assert.deepEqual(
      actual.map((n) => n.threshold),
      [50, 80, 100],
    );
    assert.deepEqual(
      forecasted.map((n) => n.threshold),
      [100],
    );
    for (const n of notifications) {
      assert.equal(n.comparisonOperator, "GREATER_THAN");
      assert.equal(n.thresholdType, "PERCENTAGE");
      assert.deepEqual(n.subscriberSnsTopicArns, [topicArn]);
    }
  });

  it("budget.infrastructure.ts removes ignoreChanges on monthly-usd and wires builders", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/core/infra/budget.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /parseBudgetLimit\(/);
    assert.match(src, /buildTopicPolicy\(/);
    assert.match(src, /buildBudgetNotifications\(/);
    assert.equal(src.includes("ignoreChanges"), false, "monthly-usd param must mirror deployed limit");
  });
});
