// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External schema validation and AWS SDK command types
import { z } from "zod";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

// Subjects under test
import { defineDynamoTable } from "@vf/shared/dynamo.schema";
import {
  DynamoReadModel,
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime/dynamo.orm";

const TestRecordSchema = z
  .object({
    pk: z.string().min(1),
    sk: z.string().min(1),
    name: z.string().min(1),
    count: z.number().int().nonnegative(),
  })
  .strict();

type TestKey = {
  pk: string;
  sk: string;
};

const TestTable = defineDynamoTable({
  logicalName: "Widget",
  hashKey: "pk",
  rangeKey: "sk",
  gsis: [{ name: "byName", hashKey: "name" }],
  ttlAttribute: "expiresAt",
  recordSchema: TestRecordSchema,
  buildKey: (key: TestKey) => ({ pk: key.pk, sk: key.sk }),
});

type ReadCommand = GetCommand | QueryCommand;
type WriteCommand = PutCommand | UpdateCommand | DeleteCommand | TransactWriteCommand;
type DynamoItem = Record<string, object | string | number | boolean | null>;

function makeConditionalCheckError(): Error {
  const err = new Error("The conditional request failed");
  err.name = "ConditionalCheckFailedException";
  return err;
}

describe("defineDynamoTable", () => {
  it("preserves logicalName, keys, gsis, ttlAttribute, and buildKey", () => {
    assert.equal(TestTable.logicalName, "Widget");
    assert.equal(TestTable.hashKey, "pk");
    assert.equal(TestTable.rangeKey, "sk");
    assert.equal(TestTable.ttlAttribute, "expiresAt");
    assert.deepEqual(TestTable.gsis, [{ name: "byName", hashKey: "name" }]);
    assert.deepEqual(TestTable.buildKey({ pk: "w#1", sk: "meta" }), { pk: "w#1", sk: "meta" });
  });
});

describe("DynamoReadModel", () => {
  it("get parses a valid item through recordSchema and returns ok(item)", async () => {
    const sent: ReadCommand[] = [];
    const validItem: DynamoItem = { pk: "w#1", sk: "meta", name: "Alpha", count: 3 };
    const client: DynamoReadClient = {
      async send(command) {
        sent.push(command);
        return { Item: validItem };
      },
    };

    const model = new DynamoReadModel(client, "widgets-dev", TestTable);
    const res = await model.get({ pk: "w#1", sk: "meta" });

    assert.equal(sent.length, 1);
    assert.ok(sent[0] instanceof GetCommand);
    assert.equal(sent[0].input.TableName, "widgets-dev");
    assert.deepEqual(sent[0].input.Key, { pk: "w#1", sk: "meta" });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data, validItem);
    }
  });

  it("get returns ok(null) when Item is undefined", async () => {
    const client: DynamoReadClient = {
      async send() {
        return { Item: undefined };
      },
    };

    const model = new DynamoReadModel(client, "widgets-dev", TestTable);
    const res = await model.get({ pk: "w#missing", sk: "meta" });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data, null);
    }
  });

  it("get returns Upstream error naming logicalName and invalid field on corrupt item", async () => {
    const client: DynamoReadClient = {
      async send() {
        return { Item: { pk: "w#1", sk: "meta", name: "Alpha" } };
      },
    };

    const model = new DynamoReadModel(client, "widgets-dev", TestTable);
    const res = await model.get({ pk: "w#1", sk: "meta" });

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.match(res.error.message, /Widget/);
      assert.match(res.error.message, /count/);
    }
  });

  it("query validates every returned item and fails with Upstream if any row is invalid", async () => {
    const validClient: DynamoReadClient = {
      async send() {
        return {
          Items: [
            { pk: "w#1", sk: "meta", name: "Alpha", count: 1 },
            { pk: "w#2", sk: "meta", name: "Beta", count: 2 },
          ],
          LastEvaluatedKey: { pk: "w#2", sk: "meta" },
        };
      },
    };

    const okModel = new DynamoReadModel(validClient, "widgets-dev", TestTable);
    const okRes = await okModel.query({
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": "w#1" },
    });
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.data.items.length, 2);
      assert.deepEqual(okRes.data.lastEvaluatedKey, { pk: "w#2", sk: "meta" });
    }

    const corruptClient: DynamoReadClient = {
      async send() {
        return {
          Items: [
            { pk: "w#1", sk: "meta", name: "Alpha", count: 1 },
            { pk: "w#2", sk: "meta", name: "Beta", count: -5 },
          ],
        };
      },
    };

    const badModel = new DynamoReadModel(corruptClient, "widgets-dev", TestTable);
    const badRes = await badModel.query({
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": "w#1" },
    });
    assert.equal(badRes.ok, false);
    if (!badRes.ok) {
      assert.equal(badRes.error.type, "Upstream");
      assert.match(badRes.error.message, /Widget/);
      assert.match(badRes.error.message, /count/);
    }
  });
});

describe("DynamoWriteModel", () => {
  it("put validates item before calling client.send and rejects invalid items with Validation", async () => {
    let calls = 0;
    const client: DynamoWriteClient = {
      async send() {
        calls += 1;
        return {};
      },
    };

    const model = new DynamoWriteModel(client, "widgets-dev", TestTable);
    const res = await model.put({
      pk: "w#1",
      sk: "meta",
      name: "",
      count: 1,
    });

    assert.equal(calls, 0);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.match(res.error.message, /Widget/);
      assert.match(res.error.message, /name/);
    }
  });

  it("put sends PutCommand with table name, validated item, and optional condition", async () => {
    const sent: WriteCommand[] = [];
    const client: DynamoWriteClient = {
      async send(command) {
        sent.push(command);
        return {};
      },
    };

    const model = new DynamoWriteModel(client, "widgets-dev", TestTable);
    const res = await model.put(
      { pk: "w#1", sk: "meta", name: "Alpha", count: 2 },
      {
        conditionExpression: "attribute_not_exists(#pk)",
        expressionAttributeNames: { "#pk": "pk" },
        expressionAttributeValues: { ":zero": 0 },
      },
    );

    assert.equal(res.ok, true);
    assert.equal(sent.length, 1);
    assert.ok(sent[0] instanceof PutCommand);
    assert.equal(sent[0].input.TableName, "widgets-dev");
    assert.deepEqual(sent[0].input.Item, { pk: "w#1", sk: "meta", name: "Alpha", count: 2 });
    assert.equal(sent[0].input.ConditionExpression, "attribute_not_exists(#pk)");
    assert.deepEqual(sent[0].input.ExpressionAttributeNames, { "#pk": "pk" });
    assert.deepEqual(sent[0].input.ExpressionAttributeValues, { ":zero": 0 });
  });

  it("put maps ConditionalCheckFailedException to Conflict", async () => {
    const client: DynamoWriteClient = {
      async send() {
        throw makeConditionalCheckError();
      },
    };

    const model = new DynamoWriteModel(client, "widgets-dev", TestTable);
    const res = await model.put(
      { pk: "w#1", sk: "meta", name: "Alpha", count: 2 },
      { conditionExpression: "attribute_not_exists(pk)" },
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Conflict");
      assert.match(res.error.message, /Widget/);
    }
  });

  it("update validates Attributes when ReturnValues is ALL_NEW", async () => {
    const validClient: DynamoWriteClient = {
      async send() {
        return {
          Attributes: { pk: "w#1", sk: "meta", name: "Updated", count: 10 },
        };
      },
    };

    const okModel = new DynamoWriteModel(validClient, "widgets-dev", TestTable);
    const okRes = await okModel.update(
      { pk: "w#1", sk: "meta" },
      {
        UpdateExpression: "SET #n = :n",
        ExpressionAttributeNames: { "#n": "name" },
        ExpressionAttributeValues: { ":n": "Updated" },
        ReturnValues: "ALL_NEW",
      },
    );
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.deepEqual(okRes.data, { pk: "w#1", sk: "meta", name: "Updated", count: 10 });
    }

    const corruptClient: DynamoWriteClient = {
      async send() {
        return {
          Attributes: { pk: "w#1", sk: "meta", name: "Updated" },
        };
      },
    };

    const badModel = new DynamoWriteModel(corruptClient, "widgets-dev", TestTable);
    const badRes = await badModel.update(
      { pk: "w#1", sk: "meta" },
      {
        UpdateExpression: "SET #n = :n",
        ExpressionAttributeNames: { "#n": "name" },
        ExpressionAttributeValues: { ":n": "Updated" },
        ReturnValues: "ALL_NEW",
      },
    );
    assert.equal(badRes.ok, false);
    if (!badRes.ok) {
      assert.equal(badRes.error.type, "Upstream");
      assert.match(badRes.error.message, /Widget/);
      assert.match(badRes.error.message, /count/);
    }
  });

  it("update returns ok(null) when Attributes are not returned and maps ConditionalCheckFailedException", async () => {
    const sent: WriteCommand[] = [];
    const client: DynamoWriteClient = {
      async send(command) {
        sent.push(command);
        return {};
      },
    };

    const model = new DynamoWriteModel(client, "widgets-dev", TestTable);
    const res = await model.update(
      { pk: "w#1", sk: "meta" },
      { UpdateExpression: "SET #c = :c", ExpressionAttributeNames: { "#c": "count" }, ExpressionAttributeValues: { ":c": 4 } },
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data, null);
    }
    assert.ok(sent[0] instanceof UpdateCommand);

    const conflictClient: DynamoWriteClient = {
      async send() {
        throw makeConditionalCheckError();
      },
    };
    const conflictModel = new DynamoWriteModel(conflictClient, "widgets-dev", TestTable);
    const conflictRes = await conflictModel.update(
      { pk: "w#1", sk: "meta" },
      { UpdateExpression: "SET #c = :c", ConditionExpression: "attribute_exists(pk)" },
    );
    assert.equal(conflictRes.ok, false);
    if (!conflictRes.ok) {
      assert.equal(conflictRes.error.type, "Conflict");
    }
  });

  it("delete sends DeleteCommand and maps ConditionalCheckFailedException to Conflict", async () => {
    const sent: WriteCommand[] = [];
    const client: DynamoWriteClient = {
      async send(command) {
        sent.push(command);
        return {};
      },
    };

    const model = new DynamoWriteModel(client, "widgets-dev", TestTable);
    const res = await model.delete({ pk: "w#1", sk: "meta" }, { conditionExpression: "attribute_exists(pk)" });
    assert.equal(res.ok, true);
    assert.equal(sent.length, 1);
    assert.ok(sent[0] instanceof DeleteCommand);
    assert.equal(sent[0].input.TableName, "widgets-dev");
    assert.deepEqual(sent[0].input.Key, { pk: "w#1", sk: "meta" });
    assert.equal(sent[0].input.ConditionExpression, "attribute_exists(pk)");

    const conflictClient: DynamoWriteClient = {
      async send() {
        throw makeConditionalCheckError();
      },
    };
    const conflictModel = new DynamoWriteModel(conflictClient, "widgets-dev", TestTable);
    const conflictRes = await conflictModel.delete({ pk: "w#1", sk: "meta" });
    assert.equal(conflictRes.ok, false);
    if (!conflictRes.ok) {
      assert.equal(conflictRes.error.type, "Conflict");
    }
  });
});
