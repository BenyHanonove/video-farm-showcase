import * as aws from "@pulumi/aws";
import type { Stage } from "@vf/shared";

export function createEventsInfrastructure(stage: Stage) {
  const busName = `vf-${stage}-events`;

  const bus = new aws.cloudwatch.EventBus("EventBus", {
    name: busName,
  });

  new aws.cloudwatch.EventArchive("EventArchive", {
    name: `${busName}-archive`,
    eventSourceArn: bus.arn,
    retentionDays: 30,
  });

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
