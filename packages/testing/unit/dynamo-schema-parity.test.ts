// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// TypeScript compiler API for AST parsing of IaC files
import ts from "typescript";

// Shared DynamoDB schema types
import { ModelCatalogTableSchema, PromptTableSchema, UserSettingsTableSchema, type GsiDefinition } from "@vf/shared";

// All 21 declarative DynamoDB table schemas across the 7 services
import { AccountSettingsTableSchema } from "@vf/account/domain/user/user.schema";
import { AiCatalogTableSchema } from "@vf/ai/domain/catalog/catalog.schema";
import { AiChannelModelTableSchema } from "@vf/ai/domain/model/model.schema";
import { AiPromptTableSchema } from "@vf/ai/domain/prompt/prompt.schema";
import { AiSelectionTableSchema } from "@vf/ai/domain/user/user.schema";
import { ChannelTableSchema } from "@vf/channels/domain/channel/channel.schema";
import { ModelSettingTableSchema } from "@vf/channels/domain/model/model.schema";
import { ArtStyleTableSchema } from "@vf/channels/domain/artStyle/artStyleTable.schema";
import { ArtStyleTableSchema as StylesStyleTableSchema } from "@vf/styles/domain/artStyle/artStyle.schema";
import { PitchChatTableSchema, PitchTableSchema } from "@vf/pitches/domain/pitches.contract";
import {
  RenderJobTableSchema,
  VideoChatTableSchema,
  VideoTableSchema,
} from "@vf/production/domain/production.contract";
import {
  ChannelMetricDailyTableSchema,
  OAuthStateTableSchema,
  VideoMetricDailyTableSchema,
  YoutubeLinkTableSchema,
} from "@vf/insights/domain/insights.contract";

interface NormalizedTableShape {
  readonly logicalName: string;
  readonly hashKey: string;
  readonly rangeKey?: string;
  readonly gsis: readonly GsiDefinition[];
  readonly ttlAttribute?: string;
}

interface ExtractedIacTable extends NormalizedTableShape {
  readonly resourceName: string;
  readonly sourceFile: string;
}

interface SchemaLike {
  readonly logicalName: string;
  readonly hashKey: string;
  readonly rangeKey?: string;
  readonly gsis?: readonly GsiDefinition[];
  readonly ttlAttribute?: string;
}

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const INFRA_FILES = [
  "services/account/infra/tables.infrastructure.ts",
  "services/ai/infra/tables.infrastructure.ts",
  "services/styles/infra/tables.infrastructure.ts",
  "services/channels/infra/tables.infrastructure.ts",
  "services/pitches/infra/tables.infrastructure.ts",
  "services/production/infra/tables.infrastructure.ts",
  "services/production/infra/render.infrastructure.ts",
  "services/insights/infra/tables.infrastructure.ts",
] as const;

const ALL_TABLE_SCHEMAS: readonly SchemaLike[] = [
  AccountSettingsTableSchema,
  AiSelectionTableSchema,
  AiCatalogTableSchema,
  AiChannelModelTableSchema,
  AiPromptTableSchema,
  ChannelTableSchema,
  ModelSettingTableSchema,
  PitchTableSchema,
  VideoTableSchema,
  RenderJobTableSchema,
  YoutubeLinkTableSchema,
  OAuthStateTableSchema,
  ChannelMetricDailyTableSchema,
  VideoMetricDailyTableSchema,
  ModelCatalogTableSchema,
  UserSettingsTableSchema,
  ArtStyleTableSchema,
  StylesStyleTableSchema,
  PromptTableSchema,
  PitchChatTableSchema,
  VideoChatTableSchema,
];

function getPropertyAssignment(
  obj: ts.ObjectLiteralExpression,
  propName: string,
): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const name = ts.isIdentifier(prop.name)
      ? prop.name.text
      : ts.isStringLiteral(prop.name)
        ? prop.name.text
        : undefined;
    if (name === propName) {
      return prop.initializer;
    }
  }
  return undefined;
}

function getStringLiteralProperty(
  obj: ts.ObjectLiteralExpression,
  propName: string,
): string | undefined {
  const init = getPropertyAssignment(obj, propName);
  if (!init) return undefined;
  assert.ok(
    ts.isStringLiteral(init),
    `Expected string literal for property "${propName}"`,
  );
  return init.text;
}

function isAwsDynamoTableExpression(expr: ts.Expression): boolean {
  if (!ts.isPropertyAccessExpression(expr) || expr.name.text !== "Table") {
    return false;
  }
  const inner = expr.expression;
  if (!ts.isPropertyAccessExpression(inner) || inner.name.text !== "dynamodb") {
    return false;
  }
  return ts.isIdentifier(inner.expression) && inner.expression.text === "aws";
}

function sortGsis(gsis: readonly GsiDefinition[]): GsiDefinition[] {
  return [...gsis]
    .map((gsi) => ({
      name: gsi.name,
      hashKey: gsi.hashKey,
      ...(gsi.rangeKey !== undefined ? { rangeKey: gsi.rangeKey } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function normalizeSchema(schema: SchemaLike): NormalizedTableShape {
  return {
    logicalName: schema.logicalName,
    hashKey: schema.hashKey,
    ...(schema.rangeKey !== undefined ? { rangeKey: schema.rangeKey } : {}),
    gsis: sortGsis(schema.gsis ?? []),
    ...(schema.ttlAttribute !== undefined ? { ttlAttribute: schema.ttlAttribute } : {}),
  };
}

function extractIacTablesFromSource(
  sourceText: string,
  sourceFile: string,
): ExtractedIacTable[] {
  const source = ts.createSourceFile(
    sourceFile,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  const tables: ExtractedIacTable[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && isAwsDynamoTableExpression(node.expression)) {
      const args = node.arguments ?? [];
      assert.ok(
        args.length >= 2,
        `Expected at least 2 arguments for new aws.dynamodb.Table(...) in ${sourceFile}`,
      );
      const [resourceArg, configArg] = args;
      assert.ok(
        resourceArg !== undefined && ts.isStringLiteral(resourceArg),
        `Expected string literal resource name for DynamoDB table in ${sourceFile}`,
      );
      assert.ok(
        configArg !== undefined && ts.isObjectLiteralExpression(configArg),
        `Expected object literal config for DynamoDB table "${resourceArg.text}" in ${sourceFile}`,
      );

      const resourceName = resourceArg.text;
      const logicalName = resourceName.endsWith("Table")
        ? resourceName.slice(0, -"Table".length)
        : resourceName;

      const hashKey = getStringLiteralProperty(configArg, "hashKey");
      assert.ok(
        hashKey !== undefined,
        `Missing hashKey on DynamoDB table "${resourceName}" in ${sourceFile}`,
      );

      const rangeKey = getStringLiteralProperty(configArg, "rangeKey");

      const gsis: GsiDefinition[] = [];
      const gsiInit = getPropertyAssignment(configArg, "globalSecondaryIndexes");
      if (gsiInit) {
        assert.ok(
          ts.isArrayLiteralExpression(gsiInit),
          `Expected array literal for globalSecondaryIndexes on "${resourceName}" in ${sourceFile}`,
        );
        for (const elem of gsiInit.elements) {
          assert.ok(
            ts.isObjectLiteralExpression(elem),
            `Expected object literal GSI entry on "${resourceName}" in ${sourceFile}`,
          );
          const name = getStringLiteralProperty(elem, "name");
          const gsiHashKey = getStringLiteralProperty(elem, "hashKey");
          const gsiRangeKey = getStringLiteralProperty(elem, "rangeKey");
          assert.ok(
            name !== undefined && gsiHashKey !== undefined,
            `GSI entry on "${resourceName}" in ${sourceFile} must specify literal name and hashKey`,
          );
          gsis.push({
            name,
            hashKey: gsiHashKey,
            ...(gsiRangeKey !== undefined ? { rangeKey: gsiRangeKey } : {}),
          });
        }
      }

      let ttlAttribute: string | undefined;
      const ttlInit = getPropertyAssignment(configArg, "ttl");
      if (ttlInit) {
        assert.ok(
          ts.isObjectLiteralExpression(ttlInit),
          `Expected object literal for ttl on "${resourceName}" in ${sourceFile}`,
        );
        const enabledInit = getPropertyAssignment(ttlInit, "enabled");
        const isDisabled =
          enabledInit !== undefined && enabledInit.kind === ts.SyntaxKind.FalseKeyword;
        if (!isDisabled) {
          ttlAttribute = getStringLiteralProperty(ttlInit, "attributeName");
        }
      }

      tables.push({
        logicalName,
        resourceName,
        sourceFile,
        hashKey,
        ...(rangeKey !== undefined ? { rangeKey } : {}),
        gsis: sortGsis(gsis),
        ...(ttlAttribute !== undefined ? { ttlAttribute } : {}),
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return tables;
}

function loadAllIacTables(): ExtractedIacTable[] {
  const extracted: ExtractedIacTable[] = [];
  for (const relPath of INFRA_FILES) {
    const absPath = path.join(REPO_ROOT, relPath);
    const sourceText = fs.readFileSync(absPath, "utf8");
    extracted.push(...extractIacTablesFromSource(sourceText, relPath));
  }
  return extracted;
}

function assertSchemaIacParity(
  iacTables: readonly ExtractedIacTable[],
  schemas: readonly SchemaLike[],
): void {
  const iacByName = new Map<string, NormalizedTableShape>();
  for (const table of iacTables) {
    assert.ok(
      !iacByName.has(table.logicalName),
      `Duplicate DynamoDB table "${table.logicalName}" found in IaC`,
    );
    iacByName.set(table.logicalName, {
      logicalName: table.logicalName,
      hashKey: table.hashKey,
      ...(table.rangeKey !== undefined ? { rangeKey: table.rangeKey } : {}),
      gsis: table.gsis,
      ...(table.ttlAttribute !== undefined ? { ttlAttribute: table.ttlAttribute } : {}),
    });
  }

  const schemaByName = new Map<string, NormalizedTableShape>();
  for (const schema of schemas) {
    assert.ok(
      !schemaByName.has(schema.logicalName),
      `Duplicate DynamoTableSchema "${schema.logicalName}" found in domain contracts`,
    );
    schemaByName.set(schema.logicalName, normalizeSchema(schema));
  }

  const missingSchemas = [...iacByName.keys()]
    .filter((name) => !schemaByName.has(name))
    .sort();
  assert.deepStrictEqual(
    missingSchemas,
    [],
    `IaC defines DynamoDB tables without matching DynamoTableSchema: ${missingSchemas.join(", ")}`,
  );

  const missingIac = [...schemaByName.keys()]
    .filter((name) => !iacByName.has(name))
    .sort();
  assert.deepStrictEqual(
    missingIac,
    [],
    `Domain contracts define DynamoTableSchema without matching IaC table: ${missingIac.join(", ")}`,
  );

  for (const [logicalName, iacShape] of iacByName.entries()) {
    const schemaShape = schemaByName.get(logicalName);
    assert.ok(schemaShape, `Missing schema for ${logicalName}`);
    assert.deepStrictEqual(
      schemaShape,
      iacShape,
      `Schema mismatch for DynamoDB table "${logicalName}"`,
    );
  }
}

describe("DynamoDB ORM schema vs IaC parity", () => {
  it("extracts all 21 DynamoDB tables from the 8 infra files", () => {
    const iacTables = loadAllIacTables();
    assert.equal(iacTables.length, 21);
    assert.deepStrictEqual(
      iacTables.map((t) => t.logicalName).sort(),
      [
        "AccountSettings",
        "AiCatalog",
        "AiChannelModel",
        "AiPrompt",
        "AiSelection",
        "ArtStyle",
        "Channel",
        "ChannelMetricDaily",
        "ModelCatalog",
        "ModelSetting",
        "OAuthState",
        "Pitch",
        "PitchChat",
        "Prompt",
        "RenderJob",
        "StylesStyle",
        "UserSettings",
        "Video",
        "VideoChat",
        "VideoMetricDaily",
        "YoutubeLink",
      ],
    );
  });

  it("matches all 20 DynamoTableSchema definitions 1-to-1 with IaC", () => {
    const iacTables = loadAllIacTables();
    assertSchemaIacParity(iacTables, ALL_TABLE_SCHEMAS);
  });

  it("detects drift when hashKey, rangeKey, GSIs, or ttlAttribute diverge", () => {
    const iacTables = loadAllIacTables();

    assert.throws(
      () =>
        assertSchemaIacParity(
          iacTables,
          ALL_TABLE_SCHEMAS.map((s) =>
            s.logicalName === "Channel" ? { ...s, hashKey: "wrongKey" } : s,
          ),
        ),
      /Schema mismatch for DynamoDB table "Channel"/,
    );

    assert.throws(
      () =>
        assertSchemaIacParity(
          iacTables,
          ALL_TABLE_SCHEMAS.map((s) =>
            s.logicalName === "Video" ? { ...s, rangeKey: "wrongRange" } : s,
          ),
        ),
      /Schema mismatch for DynamoDB table "Video"/,
    );

    assert.throws(
      () =>
        assertSchemaIacParity(
          iacTables,
          ALL_TABLE_SCHEMAS.map((s) =>
            s.logicalName === "Pitch" ? { ...s, gsis: [] } : s,
          ),
        ),
      /Schema mismatch for DynamoDB table "Pitch"/,
    );

    assert.throws(
      () =>
        assertSchemaIacParity(
          iacTables,
          ALL_TABLE_SCHEMAS.map((s) =>
            s.logicalName === "OAuthState" ? { ...s, ttlAttribute: "wrongTtl" } : s,
          ),
        ),
      /Schema mismatch for DynamoDB table "OAuthState"/,
    );
  });

  it("detects tables present only in IaC or only in schemas", () => {
    const iacTables = loadAllIacTables();

    assert.throws(
      () =>
        assertSchemaIacParity(
          iacTables,
          ALL_TABLE_SCHEMAS.filter((s) => s.logicalName !== "RenderJob"),
        ),
      /without matching DynamoTableSchema: RenderJob/,
    );

    assert.throws(
      () =>
        assertSchemaIacParity(iacTables, [
          ...ALL_TABLE_SCHEMAS,
          { logicalName: "Ghost", hashKey: "id" },
        ]),
      /without matching IaC table: Ghost/,
    );
  });
});
