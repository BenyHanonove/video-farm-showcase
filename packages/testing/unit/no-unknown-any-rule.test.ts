import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const ESLINT_CONFIG_PATH = path.resolve(REPO_ROOT, "eslint.config.mjs");
const TARGET_FILE = "packages/shared/src/json-types.ts";

const ANY_MESSAGE =
  "Do not use 'any'. Use a concrete type (or 'unknown' only in catch blocks).";
const UNKNOWN_MESSAGE =
  "Do not use 'unknown' outside a catch clause parameter. Define an explicit type or JsonValue.";
const CONSOLE_IN_CATCH_MESSAGE =
  "Do not use console.* in catch blocks; use logger.error(err).";

const eslint = new ESLint({
  cwd: REPO_ROOT,
  overrideConfigFile: ESLINT_CONFIG_PATH,
});

async function getRestrictedSyntaxMessages(code: string, filePath = TARGET_FILE) {
  const [result] = await eslint.lintText(code, { filePath });
  assert.ok(result, "Expected ESLint lintText to return a result");
  return result.messages.filter((m) => m.ruleId === "no-restricted-syntax");
}

describe("ESLint no-restricted-syntax: restrict unknown and any to CatchClause", () => {
  const passingCases = [
    {
      name: "allows catch (err: unknown)",
      code: "try { fn(); } catch (err: unknown) { void err; }",
    },
    {
      name: "allows catch (err) without annotation",
      code: "try { fn(); } catch (err) { void err; }",
    },
  ];

  for (const testCase of passingCases) {
    it(`PASSES: ${testCase.name}`, async () => {
      const messages = await getRestrictedSyntaxMessages(testCase.code);
      assert.deepEqual(
        messages.map((m) => m.message),
        [],
        `Expected no no-restricted-syntax errors for: ${testCase.code}`,
      );
    });
  }

  const failingUnknownCases = [
    {
      name: "disallows variable annotated as unknown",
      code: "const x: unknown = 1;",
    },
    {
      name: "disallows Record<string, unknown> parameter",
      code: "function f(a: Record<string, unknown>) { return a; }",
    },
    {
      name: "disallows 'as unknown as number' cast",
      code: 'const y = ("a" as unknown as number);',
    },
    {
      name: "disallows Promise<unknown> type alias",
      code: "type Bad = Promise<unknown>;",
    },
  ];

  for (const testCase of failingUnknownCases) {
    it(`FAILS: ${testCase.name}`, async () => {
      const messages = await getRestrictedSyntaxMessages(testCase.code);
      assert.equal(
        messages.length,
        1,
        `Expected 1 no-restricted-syntax error for: ${testCase.code}, got: ${JSON.stringify(messages)}`,
      );
      assert.equal(messages[0]?.message, UNKNOWN_MESSAGE);
    });
  }

  const failingAnyCases = [
    {
      name: "disallows variable annotated as any",
      code: "const z: any = 1;",
    },
    {
      name: "disallows catch (err: any)",
      code: "try { fn(); } catch (err: any) { void err; }",
    },
  ];

  for (const testCase of failingAnyCases) {
    it(`FAILS: ${testCase.name}`, async () => {
      const messages = await getRestrictedSyntaxMessages(testCase.code);
      assert.equal(
        messages.length,
        1,
        `Expected 1 no-restricted-syntax error for: ${testCase.code}, got: ${JSON.stringify(messages)}`,
      );
      assert.equal(messages[0]?.message, ANY_MESSAGE);
    });
  }

  it("preserves existing console.* restriction inside catch blocks", async () => {
    const messages = await getRestrictedSyntaxMessages(
      "try { fn(); } catch (err: unknown) { console.error(err); }",
    );
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.message, CONSOLE_IN_CATCH_MESSAGE);
  });
});
