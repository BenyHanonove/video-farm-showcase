// Node built-ins for filesystem traversal and path handling
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = join(__dirname, "..", "..", "..");

// Directories and self-referencing files excluded from scanning
const SKIP_DIRS = new Set(["node_modules", ".sst", "dist", ".git", ".worktrees"]);
const SKIP_FILES = new Set(["package-lock.json", "packages/testing/pipeline/secretScan.script.ts", "packages/testing/unit/secret-scan.test.ts"]);

// Regex patterns for common credential leaks
const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "OpenRouter API key", regex: /\bsk-or-v1-[A-Za-z0-9]{16,}\b/ },
  { name: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Google OAuth Client Secret", regex: /\bGOCSPX-[A-Za-z0-9_-]{16,}\b/ },
  { name: "Private Key Block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

// Recursively collect candidate files under rootDir
function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

// Scan text files for accidental secret patterns
export function scanSecrets(rootDir: string = DEFAULT_ROOT): string[] {
  const findings: string[] = [];
  for (const file of walkFiles(rootDir)) {
    const rel = relative(rootDir, file).replace(/\\/g, "/");
    if (SKIP_FILES.has(rel)) continue;
    if (/\.(png|jpg|jpeg|mp3|mp4|woff2?|ico)$/i.test(rel)) continue;

    const content = readFileSync(file, "utf8");
    const lines = content.split("\n");
    lines.forEach((line, idx) => {
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.regex.test(line)) {
          findings.push(`${rel}:${idx + 1}: potential ${pattern.name}`);
        }
      }
    });
  }
  return findings;
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("secretScan.script")) {
  const findings = scanSecrets(DEFAULT_ROOT);
  if (findings.length > 0) {
    console.error(`Secret scan FAILED (${findings.length} finding(s)):`);
    for (const f of findings) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("Secret scan passed (0 findings).");
}
