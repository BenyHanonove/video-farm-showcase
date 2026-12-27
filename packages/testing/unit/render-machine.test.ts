// Single render machine EC2 operations
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  CreateTagsCommand,
  DescribeInstancesCommand,
  RunInstancesCommand,
  StartInstancesCommand,
  TerminateInstancesCommand,
  type EC2Client,
} from "@aws-sdk/client-ec2";

import {
  createRenderMachine,
  decideMachineAction,
  findRenderMachines,
  startRenderMachine,
  tagRenderMachine,
  terminateRenderMachine,
  type RenderMachine,
} from "@vf/production/infrastructure/fleet/fleet.ops";

type Sent =
  | CreateTagsCommand
  | DescribeInstancesCommand
  | RunInstancesCommand
  | StartInstancesCommand
  | TerminateInstancesCommand;

// Fake EC2 client that records commands and replays canned responses
function fakeEc2(responses: object[] = []): { ec2: Pick<EC2Client, "send">; sent: Sent[] } {
  const sent: Sent[] = [];
  const send = async (command: Sent): Promise<object> => {
    sent.push(command);
    return responses.shift() ?? {};
  };
  return { ec2: { send } as Pick<EC2Client, "send">, sent };
}

const AMI = "ami-new";
const VERSION = "3";

function machine(state: string, ami = AMI, version = VERSION, instanceId = "i-1"): RenderMachine {
  return { instanceId, state, tags: { "vf:ami": ami, "vf:ltVersion": version } };
}

test("decideMachineAction covers the machine states", () => {
  const decide = (machines: RenderMachine[]) =>
    decideMachineAction({ machines, amiId: AMI, launchTemplateVersion: VERSION });

  assert.deepEqual(decide([]), { action: "create" });
  assert.deepEqual(decide([machine("pending")]), { action: "none" });
  assert.deepEqual(decide([machine("running")]), { action: "none" });
  assert.deepEqual(decide([machine("stopping")]), { action: "none" });
  assert.deepEqual(decide([machine("stopped")]), { action: "start", instanceId: "i-1" });
  assert.deepEqual(decide([machine("stopped", "ami-old")]), { action: "replace", instanceId: "i-1" });
  assert.deepEqual(decide([machine("stopped", AMI, "2")]), { action: "replace", instanceId: "i-1" });
  assert.deepEqual(decide([machine("running", "ami-old")]), { action: "none" });
  assert.deepEqual(decide([machine("terminated")]), { action: "create", previousId: "i-1" });
  assert.deepEqual(decide([machine("shutting-down")]), { action: "create", previousId: "i-1" });
  const goneA = machine("terminated", AMI, VERSION, "i-a");
  const goneB = machine("shutting-down", AMI, VERSION, "i-b");
  assert.deepEqual(decide([goneB, goneA]), { action: "create", previousId: "i-a,i-b" });
  assert.deepEqual(decide([goneA, goneB]), { action: "create", previousId: "i-a,i-b" });
  assert.deepEqual(decide([machine("stopped"), machine("running", AMI, VERSION, "i-2")]), { action: "none" });
  assert.deepEqual(decide([machine("stopped", "ami-old"), machine("stopped", AMI, VERSION, "i-2")]), {
    action: "start",
    instanceId: "i-2",
  });
});

test("findRenderMachines filters by role and stage, pages, and keeps all states", async () => {
  const { ec2, sent } = fakeEc2([
    {
      Reservations: [
        { Instances: [{ InstanceId: "i-1", State: { Name: "stopped" }, Tags: [{ Key: "vf:ami", Value: AMI }] }] },
      ],
      NextToken: "next",
    },
    { Reservations: [{ Instances: [{ InstanceId: "i-2", State: { Name: "terminated" } }] }] },
  ]);

  const machines = await findRenderMachines(ec2, { stage: "dev" });

  assert.deepEqual(machines, [
    { instanceId: "i-1", state: "stopped", tags: { "vf:ami": AMI } },
    { instanceId: "i-2", state: "terminated", tags: {} },
  ]);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0]?.input, {
    Filters: [
      { Name: "tag:vf:role", Values: ["render-worker"] },
      { Name: "tag:vf:stage", Values: ["dev"] },
    ],
  });
  assert.equal((sent[1] as DescribeInstancesCommand).input.NextToken, "next");
});

const createInput = {
  launchTemplateId: "lt-1",
  launchTemplateVersion: VERSION,
  amiId: AMI,
  stage: "dev" as const,
  nowMs: 1_200_000,
};

async function runCreate(overrides: Partial<Parameters<typeof createRenderMachine>[1]> = {}) {
  const { ec2, sent } = fakeEc2([{ Instances: [{ InstanceId: "i-9" }] }]);
  const result = await createRenderMachine(ec2, { ...createInput, ...overrides });
  return { result, input: (sent[0] as RunInstancesCommand).input };
}

test("createRenderMachine launches a stop-on-shutdown on-demand machine", async () => {
  const { result, input } = await runCreate();

  assert.deepEqual(result, { instanceId: "i-9" });
  assert.deepEqual(input.LaunchTemplate, { LaunchTemplateId: "lt-1", Version: VERSION });
  assert.equal(input.ImageId, AMI);
  assert.equal(input.MinCount, 1);
  assert.equal(input.MaxCount, 1);
  assert.equal(input.InstanceInitiatedShutdownBehavior, "stop");
  assert.equal(input.InstanceMarketOptions, undefined);
  assert.equal(input.InstanceType, undefined);
  assert.deepEqual(input.TagSpecifications, [
    {
      ResourceType: "instance",
      Tags: [
        { Key: "vf:role", Value: "render-worker" },
        { Key: "vf:stage", Value: "dev" },
        { Key: "vf:ami", Value: AMI },
        { Key: "vf:ltVersion", Value: VERSION },
      ],
    },
  ]);
  assert.match(input.ClientToken ?? "", /^[0-9a-f]{64}$/);
});

test("createRenderMachine ClientToken is stable within a window and changes with previousId", async () => {
  const base = (await runCreate()).input.ClientToken;

  assert.equal((await runCreate({ nowMs: 1_799_999 })).input.ClientToken, base);
  assert.notEqual((await runCreate({ nowMs: 1_800_000 })).input.ClientToken, base);
  assert.notEqual((await runCreate({ previousId: "i-old" })).input.ClientToken, base);
});

test("createRenderMachine ClientToken covers every request parameter", async () => {
  const base = (await runCreate()).input.ClientToken;
  const expected = createHash("sha256").update(`dev|${AMI}|lt-1|${VERSION}|||2`).digest("hex");

  assert.equal(base, expected);
  assert.notEqual((await runCreate({ launchTemplateId: "lt-2" })).input.ClientToken, base);
  assert.notEqual((await runCreate({ instanceType: "c7g.xlarge" })).input.ClientToken, base);
});

test("createRenderMachine fails when EC2 replays a dead instance", async () => {
  for (const name of ["terminated", "shutting-down"]) {
    const { ec2 } = fakeEc2([{ Instances: [{ InstanceId: "i-dead", State: { Name: name } }] }]);
    await assert.rejects(createRenderMachine(ec2, createInput), /i-dead/);
  }
});

test("createRenderMachine fails when EC2 returns no instance", async () => {
  const { ec2 } = fakeEc2([{}]);
  await assert.rejects(createRenderMachine(ec2, createInput), /instanceId/);
});

test("start, terminate and tag send the matching commands", async () => {
  const { ec2, sent } = fakeEc2();

  await startRenderMachine(ec2, "i-1");
  await terminateRenderMachine(ec2, "i-1");
  await tagRenderMachine(ec2, "i-1", "vf:ami", AMI);

  assert.ok(sent[0] instanceof StartInstancesCommand);
  assert.deepEqual(sent[0].input, { InstanceIds: ["i-1"] });
  assert.ok(sent[1] instanceof TerminateInstancesCommand);
  assert.deepEqual(sent[1].input, { InstanceIds: ["i-1"] });
  assert.ok(sent[2] instanceof CreateTagsCommand);
  assert.deepEqual(sent[2].input, { Resources: ["i-1"], Tags: [{ Key: "vf:ami", Value: AMI }] });
});
