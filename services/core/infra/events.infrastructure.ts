// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision shared EventBridge bus, 30-day archive, and SSM params
export function createEventsInfrastructure(stage: Stage) {
  const busName = `vf-${stage}-events`;

  // Cross-service domain event bus
  const bus = new aws.cloudwatch.EventBus("EventBus", {
    name: busName,
  });

  // 30-day event archive for debugging and replay
  new aws.cloudwatch.EventArchive("EventArchive", {
    name: `${busName}-archive`,
    eventSourceArn: bus.arn,
    retentionDays: 30,
  });

  // Publish event bus name and ARN to SSM for downstream services
  new aws.ssm.Parameter("SsmBusName", {
    name: `/vf/${stage}/events/bus-name`,
    type: "String",
    value: bus.name,
    overwrite: true,
  });

  new aws.ssm.Parameter("SsmBusArn", {
    name: `/vf/${stage}/events/bus-arn`,
    type: "String",
    value: bus.arn,
    overwrite: true,
  });

  return { bus };
}
