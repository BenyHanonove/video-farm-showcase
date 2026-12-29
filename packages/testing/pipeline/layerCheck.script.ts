// Node built-ins for filesystem traversal and module resolution
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

// External TypeScript AST parser
import ts from "typescript";

// The only calls allowed between services
import { SERVICE_CALLS } from "@vf/shared/config/src/consts/serviceCalls.consts";

export type Layer = "domain" | "application" | "infrastructure" | "api" | "main";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = join(__dirname, "..", "..", "..");

// Directories ignored when walking source files
const SKIP_DIRS = new Set(["node_modules", ".sst", "dist", ".git", ".worktrees"]);

function normalizeRel(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\.\//, "");
}

// Files exempt from the 4-layer import rules
export function isExempt(relPath: string): boolean {
  const p = normalizeRel(relPath);
  if (!p.endsWith(".ts") || p.endsWith(".d.ts")) return true;
  if (p.startsWith("packages/testing/")) return true;
  if (p.startsWith("scripts/")) return true;
  if (/^services\/core\/auth-guard\//.test(p)) return true;
  if (p.startsWith("packages/runtime/src/infra/")) return true;
  if (/^services\/[^/]+\/infra\//.test(p)) return true;
  if (/^services\/[^/]+\/worker\//.test(p)) return true;
  if (/^services\/[^/]+\/sst\.config\.ts$/.test(p)) return true;
  return false;
}

interface ServiceLayerInfo {
  service: string | null;
  layer: Layer | "shared" | "runtime" | "providers";
}

// Map a repo-relative file path to its owning service and layer
export function classifyFile(relPath: string): ServiceLayerInfo | null {
  const p = normalizeRel(relPath);
  if (p.startsWith("packages/shared/")) return { service: null, layer: "shared" };
  if (p.startsWith("packages/runtime/")) return { service: null, layer: "runtime" };
  if (p.startsWith("packages/providers/")) return { service: null, layer: "providers" };

  // Functions for other services: internal/ and request/ hold composition roots only, anything else stays unclassified
  const internalMatch = p.match(/^services\/([^/]+)\/(?:internal|request)\/[^/]+\.handler\.ts$/);
  if (internalMatch) return { service: internalMatch[1]!, layer: "main" };

  const svcMatch = p.match(/^services\/([^/]+)\/(domain|application|infrastructure|api)\/(.+)$/);
  if (!svcMatch) return null;
  const service = svcMatch[1]!;
  const folder = svcMatch[2] as "domain" | "application" | "infrastructure" | "api";
  const rest = svcMatch[3]!;
  if (rest === "index.ts" || rest === "main.ts" || rest.endsWith("/main.ts") || rest.endsWith(".handler.ts")) {
    return { service, layer: "main" };
  }
  return { service, layer: folder };
}

// Allowed third-party packages per architectural layer
function isAllowedExternal(layer: ServiceLayerInfo["layer"], pkg: string): boolean {
  if (layer === "main") return true;
  if (layer === "domain") return pkg === "zod";
  if (layer === "application") return false;
  if (layer === "shared") return pkg === "ulid" || pkg === "zod";
  if (layer === "runtime") {
    return (
      pkg === "@aws-sdk/client-lambda" ||
      pkg === "@aws-sdk/client-ssm" ||
      pkg === "@aws-sdk/lib-dynamodb" ||
      pkg === "aws-lambda" ||
      pkg === "http-status-codes" ||
      pkg === "zod"
    );
  }
  if (layer === "providers") {
    return pkg.startsWith("node:");
  }
  if (layer === "infrastructure") {
    return (
      pkg.startsWith("@aws-sdk/") ||
      pkg === "ulid" ||
      pkg === "uuid" ||
      pkg === "zod" ||
      pkg.startsWith("node:")
    );
  }
  if (layer === "api") {
    return (
      pkg === "aws-lambda" ||
      pkg === "class-validator" ||
      pkg === "class-transformer" ||
      pkg === "reflect-metadata" ||
      pkg === "http-status-codes" ||
      pkg === "zod"
    );
  }
  return false;
}

// Resolve workspace @vf/* and service @vf/<svc>/<layer>/* aliases into layer descriptors
function resolvePackageImport(specifier: string): ServiceLayerInfo | null {
  if (specifier === "@vf/shared" || specifier.startsWith("@vf/shared/")) {
    return { service: null, layer: "shared" };
  }
  if (specifier === "@vf/runtime" || specifier.startsWith("@vf/runtime/")) {
    return { service: null, layer: "runtime" };
  }
  if (specifier === "@vf/providers" || specifier.startsWith("@vf/providers/")) {
    return { service: null, layer: "providers" };
  }
  const svcMatch = specifier.match(/^@vf\/([^/]+)\/(domain|application|infrastructure|api)\//);
  if (svcMatch) {
    return {
      service: svcMatch[1]!,
      layer: svcMatch[2] as "domain" | "application" | "infrastructure" | "api",
    };
  }
  return null;
}

// Enforce directional import dependencies and forbid cross-service imports
function isAllowedInternal(from: ServiceLayerInfo, target: ServiceLayerInfo): boolean {
  if (from.layer === "main") return true;

  // Cross-service imports are never allowed
  if (from.service && target.service && from.service !== target.service) {
    return false;
  }

  if (from.layer === "shared") return target.layer === "shared";
  if (from.layer === "runtime") return target.layer === "runtime" || target.layer === "shared";
  if (from.layer === "providers") return target.layer === "providers" || target.layer === "shared" || target.layer === "runtime";

  if (from.layer === "domain") {
    return target.layer === "domain" || target.layer === "shared";
  }
  if (from.layer === "application") {
    return target.layer === "application" || target.layer === "domain" || target.layer === "shared";
  }
  if (from.layer === "infrastructure") {
    return (
      target.layer === "infrastructure" ||
      target.layer === "application" ||
      target.layer === "domain" ||
      target.layer === "providers" ||
      target.layer === "shared" ||
      target.layer === "runtime"
    );
  }
  if (from.layer === "api") {
    return (
      target.layer === "api" ||
      target.layer === "application" ||
      target.layer === "domain" ||
      target.layer === "shared" ||
      target.layer === "runtime"
    );
  }
  return false;
}

// Check a single import specifier from a file and return violation text if disallowed
export function violationOf(fromRel: string, specifier: string): string | null {
  const from = normalizeRel(fromRel);
  const fromInfo = classifyFile(from);
  if (!fromInfo) return `${from} -> <UNCLASSIFIED>`;
  if (fromInfo.layer === "main") return null;

  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const dir = posix.dirname(from);
    const targetRel = normalizeRel(posix.join(dir, specifier));
    const targetInfo = classifyFile(targetRel);
    if (!targetInfo || !isAllowedInternal(fromInfo, targetInfo)) {
      return `${from} -> ${specifier}`;
    }
    return null;
  }

  const pkgTarget = resolvePackageImport(specifier);
  if (pkgTarget) {
    if (!isAllowedInternal(fromInfo, pkgTarget)) {
      return `${from} -> ${specifier}`;
    }
    return null;
  }

  if (!isAllowedExternal(fromInfo.layer, specifier)) {
    return `${from} -> ${specifier}`;
  }
  return null;
}

// Parse static and dynamic import specifiers from a TypeScript file
function extractSpecifiers(filePath: string): string[] {
  const content = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const specs: string[] = [];

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return specs;
}

// Recursively collect TypeScript source files under a directory
function walkTs(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkTs(full, out);
    else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

// Verify import boundaries across packages/ and services/
export function checkLayers(rootDir: string = DEFAULT_ROOT): string[] {
  const files = [...walkTs(join(rootDir, "packages")), ...walkTs(join(rootDir, "services"))];
  const violations = new Set<string>();

  for (const file of files) {
    const rel = normalizeRel(relative(rootDir, file));
    if (isExempt(rel)) continue;
    const fromInfo = classifyFile(rel);
    if (!fromInfo) {
      violations.add(`${rel} -> <UNCLASSIFIED>`);
      continue;
    }
    for (const spec of extractSpecifiers(file)) {
      const v = violationOf(rel, spec);
      if (v) violations.add(v);
    }
  }

  return Array.from(violations).sort();
}

// Infer a Lambda's architectural layer from its name or handler path
function detectLayerFromFnName(fnName: string, configText: string): Layer | "internal" | null {
  const lower = `${fnName} ${configText}`.toLowerCase();
  if (/internal$/i.test(fnName) || /^["'`]internal\//.test(configText)) return "internal";
  if (lower.includes("domain")) return "domain";
  if (lower.includes("infrastructure") || lower.includes("infra/")) return "infrastructure";
  if (lower.includes("application") || lower.includes("app")) return "application";
  if (lower.includes("api")) return "api";
  return null;
}

// Look up a named property initializer on an object literal AST node
function getPropertyExpr(obj: ts.ObjectLiteralExpression, propName: string): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === propName) {
      return prop.initializer;
    }
  }
  return undefined;
}

// Every declaration that binds a name anywhere in the file, imports and parameters included
function bindingsOf(sf: ts.SourceFile, name: string): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    const binds =
      ts.isVariableDeclaration(node) ||
      ts.isParameter(node) ||
      ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassDeclaration(node) ||
      ts.isClassExpression(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isModuleDeclaration(node) ||
      ts.isImportClause(node) ||
      ts.isImportSpecifier(node) ||
      ts.isNamespaceImport(node) ||
      ts.isImportEqualsDeclaration(node);
    if (binds && node.name && ts.isIdentifier(node.name) && node.name.text === name) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

// Whether the name appears on the left of any assignment, so that its value or a member of it may change
function isAssigned(sf: ts.SourceFile, name: string): boolean {
  const mentions = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && node.text === name) || (ts.forEachChild(node, (child) => mentions(child) || undefined) ?? false);
  const visit = (node: ts.Node): boolean => {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment && mentions(node.left)) return true;
    }
    if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer) && mentions(node.initializer)) {
      return true;
    }
    return ts.forEachChild(node, (child) => visit(child) || undefined) ?? false;
  };
  return visit(sf);
}

// Source text of the only binding of a name, when that is a const which nothing changes
function constValue(sf: ts.SourceFile, name: string): string | undefined {
  const [binding, ...others] = bindingsOf(sf, name);
  if (!binding || others.length > 0 || !ts.isVariableDeclaration(binding) || isAssigned(sf, name)) return undefined;
  if (!(ts.getCombinedNodeFlags(binding) & ts.NodeFlags.Const)) return undefined;
  return binding.initializer?.getText(sf);
}

// Whether the only binding of a name is its import, not renamed, from the given module
function isImportedFrom(sf: ts.SourceFile, name: string, module: string): boolean {
  const [binding, ...others] = bindingsOf(sf, name);
  if (!binding || others.length > 0 || isAssigned(sf, name)) return false;
  if (!ts.isNamespaceImport(binding) && !(ts.isImportSpecifier(binding) && !binding.propertyName)) return false;
  let node: ts.Node = binding;
  while (!ts.isImportDeclaration(node)) node = node.parent;
  return ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === module;
}

// Whether a name is only ever a plain parameter of the given type
function isPlainParameter(sf: ts.SourceFile, name: string, type: string): boolean {
  const bindings = bindingsOf(sf, name);
  return (
    bindings.length > 0 &&
    !isAssigned(sf, name) &&
    bindings.every((b) => ts.isParameter(b) && !b.initializer && !b.dotDotDotToken && b.type?.getText(sf) === type)
  );
}

// Whether a resource is a constant holding the ARN of a function that SERVICE_CALLS lets this service invoke
function isListedServiceTarget(resource: ts.Expression, sf: ts.SourceFile, service: string): boolean {
  if (!ts.isIdentifier(resource)) return false;
  const text = (constValue(sf, resource.text) ?? "").replace(/\s+/g, "").replace(/,\)/g, ")");
  const target =
    /^region\.apply\(\(r\)=>buildLambdaFunctionArn\(r,accountId,serviceFunctionName\(stage,"([a-z]+)","([a-z]+)"\)\)\)$/.exec(text);
  const listed = SERVICE_CALLS.some(
    (call) =>
      call.owner === target?.[1] &&
      call.fn === target[2] &&
      call.callers.some((caller) => caller === service) &&
      // Only the videos state machine may invoke render-request, never a videos Lambda
      !(call.owner === "render" && call.fn === "request"),
  );
  // The names in that text must be the real helpers and values, not look-alikes from this file
  return (
    listed &&
    isImportedFrom(sf, "buildLambdaFunctionArn", "@vf/shared") &&
    isImportedFrom(sf, "serviceFunctionName", "@vf/runtime") &&
    isImportedFrom(sf, "Stage", "@vf/shared") &&
    isImportedFrom(sf, "aws", "@pulumi/aws") &&
    constValue(sf, "region") === "aws.getRegionOutput().region" &&
    isPlainParameter(sf, "stage", "Stage") &&
    isPlainParameter(sf, "accountId", "string")
  );
}

interface IamStatement {
  actions: string[];
  resources: ts.Expression;
  conditional: boolean;
}

const STATEMENT_KEYS: ReadonlySet<string> = new Set(["actions", "resources", "conditions"]);

// Statements of a function's permissions, or null when any part is not written out in place
function readPermissions(config: ts.ObjectLiteralExpression): IamStatement[] | null {
  // A spread, shorthand, quoted or computed key could set permissions without being seen
  const plain = config.properties.every((prop) => ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name));
  const named = config.properties.filter((prop) => prop.name && ts.isIdentifier(prop.name) && prop.name.text === "permissions");
  if (!plain || named.length > 1) return null;
  const perms = getPropertyExpr(config, "permissions");
  if (!perms) return [];
  if (!ts.isArrayLiteralExpression(perms)) return null;

  const statements: IamStatement[] = [];
  for (const element of perms.elements) {
    if (!ts.isObjectLiteralExpression(element)) return null;
    const keys = element.properties.map((prop) => (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) ? prop.name.text : ""));
    if (new Set(keys).size !== keys.length || !keys.every((key) => STATEMENT_KEYS.has(key))) return null;
    const actions = getPropertyExpr(element, "actions");
    const resources = getPropertyExpr(element, "resources");
    if (!actions || !resources || !ts.isArrayLiteralExpression(actions)) return null;
    const names = actions.elements.flatMap((action) => (ts.isStringLiteral(action) ? [action.text] : []));
    if (names.length !== actions.elements.length) return null;
    statements.push({ actions: names, resources, conditional: keys.includes("conditions") });
  }
  return statements;
}

// Whether an action reaches Lambda in any way other than the exact invoke action
function isForbiddenLambdaAction(action: string): boolean {
  const service = action.split(":")[0]!.toLowerCase();
  return /[*?]/.test(service) || (service === "lambda" && action !== "lambda:InvokeFunction");
}

// Whether every invoke statement names only listed functions of other services
function invokesOnlyListedServices(statements: IamStatement[], sf: ts.SourceFile, service: string): boolean {
  return statements
    .filter((statement) => statement.actions.includes("lambda:InvokeFunction"))
    .every(({ resources, conditional }) => {
      if (conditional || !ts.isArrayLiteralExpression(resources) || resources.elements.length === 0) return false;
      return resources.elements.every((resource) => isListedServiceTarget(resource, sf, service));
    });
}

// Verify IaC Lambda IAM invoke permissions match the allowed call graph
export function checkIacIam(rootDir: string = DEFAULT_ROOT): string[] {
  const servicesDir = join(rootDir, "services");
  if (!existsSync(servicesDir)) return [];

  const iacFiles = walkTs(servicesDir).filter((f) => {
    const rel = normalizeRel(relative(rootDir, f));
    return /^services\/[^/]+\/(sst\.config\.ts|infra\/.+\.ts)$/.test(rel);
  });

  const violations: string[] = [];

  for (const file of iacFiles) {
    const rel = normalizeRel(relative(rootDir, file));
    const content = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);

    function visit(node: ts.Node): void {
      if (
        ts.isNewExpression(node) &&
        node.expression.getText(sf).endsWith("Function") &&
        node.arguments &&
        node.arguments.length >= 2
      ) {
        const nameArg = node.arguments[0]!;
        const cfgArg = node.arguments[1]!;
        const fnName = ts.isStringLiteral(nameArg) ? nameArg.text : nameArg.getText(sf);

        if (ts.isObjectLiteralExpression(cfgArg)) {
          const handlerExpr = getPropertyExpr(cfgArg, "handler");
          const layer = detectLayerFromFnName(fnName, handlerExpr?.getText(sf) ?? "");
          const permsExpr = getPropertyExpr(cfgArg, "permissions");
          const linkExpr = getPropertyExpr(cfgArg, "link");
          const permsText = permsExpr?.getText(sf) ?? "";
          const linkText = linkExpr?.getText(sf) ?? "";

          const statements = readPermissions(cfgArg);
          if (statements === null) {
            violations.push(`[IAC-IAM] ${rel}: ${fnName} must write its config and permissions out in place`);
          } else if (statements.some((statement) => statement.actions.some(isForbiddenLambdaAction))) {
            violations.push(`[IAC-IAM] ${rel}: ${fnName} may use no lambda action except lambda:InvokeFunction`);
          }

          if (layer === "domain") {
            if (permsExpr || linkExpr) {
              violations.push(`[IAC-IAM] ${rel}: ${fnName} (domain) must have no permissions or links`);
            }
          } else if (layer === "application") {
            if (/\bapiFn\b/i.test(`${permsText} ${linkText}`) || /dynamodb:|s3:|sqs:|states:|ec2:|events:|secretsmanager:/i.test(permsText)) {
              violations.push(`[IAC-IAM] ${rel}: ${fnName} (application) may only invoke infrastructure/domain`);
            }
          } else if (layer === "api") {
            if (/\b(infra|infrastructure|domain)Fn\b/i.test(`${permsText} ${linkText}`) || /dynamodb:|s3:|sqs:|states:|ec2:|events:|secretsmanager:/i.test(permsText)) {
              violations.push(`[IAC-IAM] ${rel}: ${fnName} (api) may only invoke application`);
            }
          } else {
            // Infrastructure, functions for other services, and any function whose layer cannot be told
            const listedOnly = statements !== null && invokesOnlyListedServices(statements, sf, rel.split("/")[1]!);
            if (!listedOnly || /\b(api|application|domain)Fn\b/i.test(linkText)) {
              violations.push(`[IAC-IAM] ${rel}: ${fnName} (${layer ?? "unknown layer"}) must not invoke other layers`);
            }
          }
        } else {
          violations.push(`[IAC-IAM] ${rel}: ${fnName} must write its config and permissions out in place`);
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  return violations;
}

// Forbidden imports in CQRS read and write repositories
const READ_REPO_FORBIDDEN_IMPORTS = new Set([
  "PutCommand",
  "UpdateCommand",
  "DeleteCommand",
  "TransactWriteCommand",
  "BatchWriteCommand",
  "DynamoWriteModel",
]);
const WRITE_REPO_FORBIDDEN_IMPORTS = new Set(["ScanCommand"]);

// Collect imported symbol names (original names for aliased named imports)
function extractImportedNames(sf: ts.SourceFile): string[] {
  const names: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && node.importClause) {
      if (node.importClause.name) {
        names.push(node.importClause.name.text);
      }
      const bindings = node.importClause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          names.push(el.propertyName ? el.propertyName.text : el.name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return names;
}

// Detect whether an op string represents a write/mutation operation in queries.ts
function isWriteOpInQuery(op: string): boolean {
  if (op.includes(".command.")) return true;
  if (/Write/.test(op)) return true;
  const lastSegment = op.split(".").pop() ?? op;
  return /^(put|update|delete)([A-Z]|$)/i.test(lastSegment);
}

// Check whether a conditional expression checks HTTP method === "GET"
function isGetMethodGuard(expr: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expr)) {
    return isGetMethodGuard(expr.expression);
  }
  if (!ts.isBinaryExpression(expr)) return false;
  const op = expr.operatorToken.kind;
  if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
    return isGetMethodGuard(expr.left) || isGetMethodGuard(expr.right);
  }
  if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) {
    const leftIsMethod = ts.isIdentifier(expr.left)
      ? expr.left.text === "method"
      : ts.isPropertyAccessExpression(expr.left) && expr.left.name.text === "method";
    const rightIsMethod = ts.isIdentifier(expr.right)
      ? expr.right.text === "method"
      : ts.isPropertyAccessExpression(expr.right) && expr.right.name.text === "method";
    const leftIsGet = ts.isStringLiteral(expr.left) && expr.left.text.toUpperCase() === "GET";
    const rightIsGet = ts.isStringLiteral(expr.right) && expr.right.text.toUpperCase() === "GET";
    return (leftIsMethod && rightIsGet) || (rightIsMethod && leftIsGet);
  }
  return false;
}

// Extract string literal op names from `*.call(layer, "<op>", ...)` expressions
function extractInvokerCallOps(root: ts.Node): string[] {
  const ops: string[] = [];
  function visit(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "call" &&
      node.arguments.length >= 2 &&
      node.arguments[1] !== undefined &&
      ts.isStringLiteral(node.arguments[1])
    ) {
      ops.push(node.arguments[1].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(root);
  return ops;
}

// Verify static CQRS read/write separation boundaries across all services
export function checkCqrs(rootDir: string = DEFAULT_ROOT): string[] {
  const servicesDir = join(rootDir, "services");
  if (!existsSync(servicesDir)) return [];

  const violations = new Set<string>();
  const files = walkTs(servicesDir);

  for (const file of files) {
    const rel = normalizeRel(relative(rootDir, file));

    // Rule 1: services/*/application/(queries.ts|*.query.ts) must not import write repos or invoke write ops
    if (/^services\/[^/]+\/application\/(queries|[^/]+\.query|queries\/.+)\.ts$/.test(rel)) {
      for (const spec of extractSpecifiers(file)) {
        if (spec.includes("-write-repo") || spec.includes(".writeRepo") || spec.includes("/write.repository")) {
          violations.add(`[CQRS] CQRS violation: ${rel} must not import write repository "${spec}"`);
        }
      }
      const content = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
      for (const op of extractInvokerCallOps(sf)) {
        if (isWriteOpInQuery(op)) {
          violations.add(`[CQRS] CQRS violation: ${rel} must not invoke write op "${op}"`);
        }
      }
    }

    // Rule 2: services/*/infrastructure/(*-read-repo.ts|*.readRepo.ts) must not import write commands or DynamoWriteModel
    if (/^services\/[^/]+\/infrastructure\/(?:[^/]+(-read-repo|\.readRepo)|[^/]+\/read\.repository)\.ts$/.test(rel)) {
      const content = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
      for (const name of extractImportedNames(sf)) {
        if (READ_REPO_FORBIDDEN_IMPORTS.has(name)) {
          violations.add(`[CQRS] CQRS violation: ${rel} (read-repo) must not import ${name}`);
        }
      }
    }

    // Rule 3: services/*/infrastructure/(*-write-repo.ts|*.writeRepo.ts) must not import ScanCommand
    if (/^services\/[^/]+\/infrastructure\/(?:[^/]+(-write-repo|\.writeRepo)|[^/]+\/write\.repository)\.ts$/.test(rel)) {
      const content = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
      for (const name of extractImportedNames(sf)) {
        if (WRITE_REPO_FORBIDDEN_IMPORTS.has(name)) {
          violations.add(`[CQRS] CQRS violation: ${rel} (write-repo) must not import ${name}`);
        }
      }
    }

    // Rule 4: services/*/api/(routes.ts|*.routes.ts) must not invoke .command.* inside GET route branches
    if (/^services\/[^/]+\/api\/(routes|[^/]+\.routes)\.ts$/.test(rel)) {
      const content = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
      function visitRoutes(node: ts.Node): void {
        if (ts.isIfStatement(node) && isGetMethodGuard(node.expression)) {
          const condText = node.expression.getText(sf);
          for (const op of extractInvokerCallOps(node.thenStatement)) {
            if (!op.includes(".command.")) continue;
            // OAuth 2.0 browser redirects are required by spec to use HTTP GET (05-api-and-pipelines.md)
            if (
              (rel === "services/youtube/api/routes.ts" || rel === "services/youtube/api/youtube.routes.ts") &&
              op === "youtube.command.completeLink" &&
              condText.includes("/youtube/oauth/callback")
            ) {
              continue;
            }
            violations.add(
              `[CQRS] CQRS violation: ${rel} must not invoke "${op}" inside a GET route branch`,
            );
          }
        }
        ts.forEachChild(node, visitRoutes);
      }
      visitRoutes(sf);
    }
  }

  return Array.from(violations).sort();
}

// Approved H9 role suffixes for camelCase source filenames (<camelCaseBase>.<role>.ts)
const APPROVED_ROLE_SUFFIXES = new Set([
  "dto",
  "contract",
  "schema",
  "orm",
  "types",
  "config",
  "helper",
  "error",
  "logger",
  "guard",
  "handler",
  "client",
  "provider",
  "cache",
  "factory",
  "prompt",
  "auth",
  "consts",
  "read",
  "write",
  "validation",
  "utils",
  "rules",
  "infra",
  "http",
  "retry",
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "routes",
  "query",
  "command",
  "domain",
  "readRepo",
  "writeRepo",
  "repository",
  "ops",
  "job",
  "step",
  "worker",
  "cli",
  "script",
  "infrastructure",
]);

const NAMING_SKIP_DIR_RE = /(?:^|\/)(?:node_modules|\.sst|dist|\.git|\.worktrees)(?:\/|$)/;
const NAMING_SCOPE_RE = /^(?:packages|services|scripts)\//;
const NAMING_PATTERN_RE = /^([a-z][a-zA-Z0-9]*)\.([a-zA-Z][a-zA-Z0-9]*)\.ts$/;

// Enforce H9 camelCase role-suffix naming and no-hyphen rule across packages/, services/, and scripts/
export function checkFileNaming(files: string[]): string[] {
  const violations = new Set<string>();

  for (const rawPath of files) {
    const p = normalizeRel(rawPath);
    if (!NAMING_SCOPE_RE.test(p)) continue;
    if (NAMING_SKIP_DIR_RE.test(p)) continue;
    if (!p.endsWith(".ts") || p.endsWith(".d.ts") || p.endsWith(".test.ts")) continue;

    const base = posix.basename(p);
    if (base === "index.ts" || base === "routes.ts" || base === "sst.config.ts") continue;
    if (/^services\/[^/]+\/application\/(commands|queries|jobs)\/([a-z][a-zA-Z0-9]*\/)?[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+\.ts$/.test(p)) continue;

    const match = base.match(NAMING_PATTERN_RE);
    if (!match) {
      if (base.includes("-")) {
        violations.add(`[NAMING] ${p}: filename must be camelCase with no hyphens (<camelCaseBase>.<role>.ts)`);
      } else {
        violations.add(`[NAMING] ${p}: filename must match <camelCaseBase>.<role>.ts`);
      }
      continue;
    }

    const role = match[2]!;
    if (!APPROVED_ROLE_SUFFIXES.has(role)) {
      violations.add(`[NAMING] ${p}: unapproved role suffix ".${role}"`);
    }
  }

  return Array.from(violations).sort();
}

// Reject AWS SDK InvokeCommand usage in any service outside @vf/runtime
export function checkLambdaSdkInvoke(rootDir: string = DEFAULT_ROOT): string[] {
  const servicesDir = join(rootDir, "services");
  if (!existsSync(servicesDir)) return [];

  const violations = new Set<string>();
  const files = walkTs(servicesDir);

  for (const file of files) {
    const rel = normalizeRel(relative(rootDir, file));
    if (/^services\/[^/]+\/(sst\.config\.ts|infra\/.+\.ts)$/.test(rel)) continue;

    const content = readFileSync(file, "utf8");
    if (!content.includes("InvokeCommand")) continue;
    const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
    let flagged = false;

    function visit(node: ts.Node): void {
      if (flagged) return;
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === "@aws-sdk/client-lambda" &&
        node.importClause?.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings) &&
        node.importClause.namedBindings.elements.some(
          (el) => (el.propertyName ? el.propertyName.text : el.name.text) === "InvokeCommand",
        )
      ) {
        flagged = true;
        violations.add(`[SDK-INVOKE] ${rel}: must not import InvokeCommand outside @vf/runtime`);
        return;
      }
      if (
        ts.isNewExpression(node) &&
        ((ts.isIdentifier(node.expression) && node.expression.text === "InvokeCommand") ||
          (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "InvokeCommand"))
      ) {
        flagged = true;
        violations.add(`[SDK-INVOKE] ${rel}: must not construct InvokeCommand outside @vf/runtime`);
        return;
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  return Array.from(violations).sort();
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("layerCheck.script")) {
  const importViolations = checkLayers(DEFAULT_ROOT);
  const iamViolations = checkIacIam(DEFAULT_ROOT);
  const cqrsViolations = checkCqrs(DEFAULT_ROOT);
  const sdkInvokeViolations = checkLambdaSdkInvoke(DEFAULT_ROOT);
  const namingFiles = [
    ...walkTs(join(DEFAULT_ROOT, "packages")),
    ...walkTs(join(DEFAULT_ROOT, "services")),
    ...walkTs(join(DEFAULT_ROOT, "scripts")),
  ].map((f) => normalizeRel(relative(DEFAULT_ROOT, f)));
  const namingViolations = checkFileNaming(namingFiles);
  const all = [...importViolations, ...iamViolations, ...cqrsViolations, ...sdkInvokeViolations, ...namingViolations];
  if (all.length > 0) {
    console.error(`Found ${all.length} layer/IAM/CQRS/SDK-invoke/naming violation(s):`);
    for (const v of all) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log("Layer check passed (0 violations).");
}
