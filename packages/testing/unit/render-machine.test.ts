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
import {
  ensureRenderMachine,
  onMachineStopped,
  RESTART_LIMIT,
  RESTART_WINDOW_MS,
  routeRenderMachineEvent,
  type RenderMachineDeps,
  type RenderMachineSettings,
} from "@vf/production/infrastructure/jobs/renderMachine.job";
import { ConfigError } from "@vf/shared";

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

// Lambda decisions against fake dependencies that record every EC2 side effect
const NOW = 10 * RESTART_WINDOW_MS;

function fakeDeps(
  options: {
    machines?: RenderMachine[];
    queue?: { visible: number; inFlight: number };
    settings?: Partial<RenderMachineSettings>;
  } = {},
): { deps: RenderMachineDeps; calls: string[] } {
  const calls: string[] = [];
  const deps: RenderMachineDeps = {
    listMachines: async () => {
      calls.push("list");
      return options.machines ?? [];
    },
    getQueueCounts: async () => options.queue ?? { visible: 1, inFlight: 0 },
    getSettings: async () => ({ amiId: AMI, maxInstances: 1, ...options.settings }),
    launchTemplateVersion: VERSION,
    create: async (input) => {
      calls.push(`create ${input.amiId} ${input.instanceType ?? "-"} ${input.previousId ?? "-"}`);
      return { instanceId: "i-new" };
    },
    start: async (id) => {
      calls.push(`start ${id}`);
    },
    terminate: async (id) => {
      calls.push(`terminate ${id}`);
    },
    setTag: async (id, key, value) => {
      calls.push(`tag ${id} ${key}=${value}`);
    },
  };
  return { deps, calls };
}

function stoppedWithRestarts(times: number[]): RenderMachine {
  const base = machine("stopped");
  return { ...base, tags: { ...base.tags, "vf:restarts": times.join(",") } };
}

test("ensureRenderMachine creates, starts, replaces or leaves the machine", async () => {
  const none = fakeDeps({ settings: { instanceType: "c7g.xlarge" } });
  assert.deepEqual(await ensureRenderMachine(none.deps), { action: "create" });
  assert.deepEqual(none.calls, ["list", `create ${AMI} c7g.xlarge -`]);

  const gone = fakeDeps({ machines: [machine("terminated")] });
  await ensureRenderMachine(gone.deps);
  assert.deepEqual(gone.calls, ["list", `create ${AMI} - i-1`]);

  const stopped = fakeDeps({ machines: [machine("stopped")] });
  assert.deepEqual(await ensureRenderMachine(stopped.deps), { action: "start" });
  assert.deepEqual(stopped.calls, ["list", "start i-1"]);

  const outdated = fakeDeps({ machines: [machine("stopped", "ami-old")] });
  assert.deepEqual(await ensureRenderMachine(outdated.deps), { action: "replace" });
  assert.deepEqual(outdated.calls, ["list", "terminate i-1", `create ${AMI} - i-1`]);

  const running = fakeDeps({ machines: [machine("running")] });
  assert.deepEqual(await ensureRenderMachine(running.deps), { action: "none" });
  assert.deepEqual(running.calls, ["list"]);
});

test("ensureRenderMachine rejects a blocked configuration before any EC2 call", async () => {
  const blocked: [Partial<RenderMachineSettings>, RegExp][] = [
    [{ amiId: "unconfigured" }, /render-ami-id/],
    [{ amiId: " " }, /render-ami-id/],
    [{ maxInstances: 0 }, /max-instances/],
  ];
  for (const [settings, named] of blocked) {
    const { deps, calls } = fakeDeps({ settings });
    await assert.rejects(ensureRenderMachine(deps), (err: Error) => err instanceof ConfigError && named.test(err.message));
    assert.deepEqual(calls, []);
  }
});

test("onMachineStopped restarts only when a job is waiting", async () => {
  const idle = fakeDeps({ machines: [machine("stopped")], queue: { visible: 0, inFlight: 0 } });
  assert.deepEqual(await onMachineStopped(idle.deps, "i-1", NOW), { action: "none" });
  assert.deepEqual(idle.calls, ["list"]);

  for (const queue of [{ visible: 1, inFlight: 0 }, { visible: 0, inFlight: 1 }]) {
    const waiting = fakeDeps({ machines: [machine("stopped")], queue });
    assert.deepEqual(await onMachineStopped(waiting.deps, "i-1", NOW), { action: "start" });
    assert.deepEqual(waiting.calls, ["list", `tag i-1 vf:restarts=${NOW}`, "start i-1"]);
  }
});

test("onMachineStopped stops restarting at the limit within the window", async () => {
  const recent = Array.from({ length: RESTART_LIMIT }, (_, i) => NOW - 1000 * (i + 1));
  const { deps, calls } = fakeDeps({ machines: [stoppedWithRestarts(recent)] });
  await assert.rejects(onMachineStopped(deps, "i-1", NOW), { message: "render machine restart limit reached" });
  assert.deepEqual(calls, ["list"]);
});

test("onMachineStopped forgets restarts older than the window", async () => {
  const old = Array.from({ length: RESTART_LIMIT }, (_, i) => NOW - RESTART_WINDOW_MS - 1000 * i);
  const { deps, calls } = fakeDeps({ machines: [stoppedWithRestarts([...old, NOW - 5])] });
  assert.deepEqual(await onMachineStopped(deps, "i-1", NOW), { action: "start" });
  assert.deepEqual(calls, ["list", `tag i-1 vf:restarts=${NOW - 5},${NOW}`, "start i-1"]);
});

test("onMachineStopped ignores unknown machines and blocked configurations", async () => {
  const unknown = fakeDeps({ machines: [machine("stopped")] });
  assert.deepEqual(await onMachineStopped(unknown.deps, "i-other", NOW), { action: "none" });
  assert.deepEqual(unknown.calls, ["list"]);

  for (const settings of [{ maxInstances: 0 }, { amiId: "unconfigured" }]) {
    const { deps, calls } = fakeDeps({ machines: [machine("stopped")], settings });
    assert.deepEqual(await onMachineStopped(deps, "i-1", NOW), { action: "none" });
    assert.deepEqual(calls, ["list"]);
  }
});

// A real EC2 state-change event carries its own source
const EVENT_AT = NOW - 2000;
const stoppedEvent = {
  source: "aws.ec2" as const,
  "detail-type": "EC2 Instance State-change Notification",
  time: new Date(EVENT_AT).toISOString(),
  detail: { "instance-id": "i-1", state: "stopped" },
};

test("routeRenderMachineEvent sends EC2 events to the stopped path and workflow calls to ensure", async () => {
  const fromEc2 = fakeDeps({ machines: [machine("stopped")] });
  assert.deepEqual(await routeRenderMachineEvent(fromEc2.deps, stoppedEvent, NOW), { action: "start" });
  assert.deepEqual(fromEc2.calls, ["list", `tag i-1 vf:restarts=${EVENT_AT}`, "start i-1"]);

  const fromWorkflow = fakeDeps({ machines: [machine("stopped")], queue: { visible: 0, inFlight: 0 } });
  assert.deepEqual(await routeRenderMachineEvent(fromWorkflow.deps, { source: "workflow" }, NOW), { action: "start" });
  assert.deepEqual(fromWorkflow.calls, ["list", "start i-1"]);
});

test("onMachineStopped trusts the event over a listing that still says stopping", async () => {
  const lagging = fakeDeps({ machines: [machine("stopping")] });
  assert.deepEqual(await onMachineStopped(lagging.deps, "i-1", NOW), { action: "start" });
  assert.deepEqual(lagging.calls, ["list", `tag i-1 vf:restarts=${NOW}`, "start i-1"]);

  for (const state of ["pending", "running"]) {
    const busy = fakeDeps({ machines: [machine(state)] });
    assert.deepEqual(await onMachineStopped(busy.deps, "i-1", NOW), { action: "none" });
    assert.deepEqual(busy.calls, ["list"]);
  }
});

test("onMachineStopped does not count a restart when there is nothing to do", async () => {
  const other = machine("running", AMI, VERSION, "i-2");
  const { deps, calls } = fakeDeps({ machines: [machine("stopped"), other] });
  assert.deepEqual(await onMachineStopped(deps, "i-1", NOW), { action: "none" });
  assert.deepEqual(calls, ["list"]);
});

test("onMachineStopped counts retries of one event once", async () => {
  const earlier = Array.from({ length: RESTART_LIMIT - 1 }, (_, i) => NOW - 10_000 * (i + 1));
  const { deps, calls } = fakeDeps({ machines: [stoppedWithRestarts([...earlier, EVENT_AT])] });
  assert.deepEqual(await onMachineStopped(deps, "i-1", NOW, EVENT_AT), { action: "start" });
  assert.deepEqual(calls, ["list", "start i-1"]);
});

test("onMachineStopped rejects when start fails", async () => {
  const { deps, calls } = fakeDeps({ machines: [machine("stopped")] });
  deps.start = async () => {
    throw new Error("IncorrectInstanceState");
  };
  await assert.rejects(onMachineStopped(deps, "i-1", NOW, EVENT_AT), /IncorrectInstanceState/);
  assert.deepEqual(calls, ["list", `tag i-1 vf:restarts=${EVENT_AT}`]);
});

test("ensureRenderMachine asks for a retry while the machine is still stopping", async () => {
  const stopping = fakeDeps({ machines: [machine("stopping")] });
  await assert.rejects(
    ensureRenderMachine(stopping.deps),
    (err: Error) => !(err instanceof ConfigError) && err.message === "render machine is still stopping",
  );
  assert.deepEqual(stopping.calls, ["list"]);

  for (const state of ["pending", "running"]) {
    const up = fakeDeps({ machines: [machine("stopping"), machine(state, AMI, VERSION, "i-2")] });
    assert.deepEqual(await ensureRenderMachine(up.deps), { action: "none" });
  }
});

test("an unparsable event time falls back to now and still counts against the limit", async () => {
  const bad = { ...stoppedEvent, time: "garbage" };

  const first = fakeDeps({ machines: [machine("stopped")] });
  assert.deepEqual(await routeRenderMachineEvent(first.deps, bad, NOW), { action: "start" });
  assert.deepEqual(first.calls, ["list", `tag i-1 vf:restarts=${NOW}`, "start i-1"]);

  const recent = Array.from({ length: RESTART_LIMIT }, (_, i) => NOW - 1000 * (i + 1));
  const full = fakeDeps({ machines: [stoppedWithRestarts(recent)] });
  await assert.rejects(routeRenderMachineEvent(full.deps, bad, NOW), { message: "render machine restart limit reached" });
  assert.deepEqual(full.calls, ["list"]);
});
