import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SSMClient } from "@aws-sdk/client-ssm";

import { deleteOpenRouterKey, putOpenRouterKey } from "@vf/scripts/openRouterKey/src/openRouterKey.utils";

function fakeSsm(failWith?: string) {
  const sent: { name: string; input: object }[] = [];
  const send = async (command: { constructor: { name: string }; input: object }) => {
    sent.push({ name: command.constructor.name, input: command.input });
    if (failWith) throw Object.assign(new Error("boom"), { name: failWith });
    return {};
  };
  return { ssm: { send } as Pick<SSMClient, "send">, sent };
}

describe("openRouter key", () => {
  it("puts an encrypted, overwritable parameter", async () => {
    const { ssm, sent } = fakeSsm();
    await putOpenRouterKey(ssm, "live", " sk-test ");
    assert.deepEqual(sent, [
      {
        name: "PutParameterCommand",
        input: { Name: "/vf/live/openrouter/api-key", Type: "SecureString", Value: "sk-test", Overwrite: true },
      },
    ]);
  });

  it("rejects an empty key without calling AWS", async () => {
    const { ssm, sent } = fakeSsm();
    await assert.rejects(putOpenRouterKey(ssm, "dev", "  "), /empty/);
    assert.equal(sent.length, 0);
  });

  it("deletes the parameter of the stage", async () => {
    const { ssm, sent } = fakeSsm();
    await deleteOpenRouterKey(ssm, "dev");
    assert.deepEqual(sent, [{ name: "DeleteParameterCommand", input: { Name: "/vf/dev/openrouter/api-key" } }]);
  });

  it("treats deleting a missing key as done", async () => {
    await deleteOpenRouterKey(fakeSsm("ParameterNotFound").ssm, "dev");
  });
});
