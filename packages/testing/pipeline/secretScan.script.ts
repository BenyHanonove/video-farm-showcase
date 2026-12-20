// Node built-ins for child process, filesystem traversal, and path handling
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = join(__dirname, "..", "..", "..");

// Directories (fallback walk only) and self-referencing files excluded from scanning
const SKIP_DIRS = new Set(["node_modules", ".sst", "dist", ".git", ".worktrees"]);
const SKIP_FILES = new Set([
  "package-lock.json",
  "packages/testing/pipeline/secretScan.script.ts",
  "packages/testing/unit/secret-scan.test.ts",
]);
const BINARY_SNIFF_BYTES = 8192;

// Regex patterns for common credential and token leaks
const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "OpenRouter API key", regex: /\bsk-or-v1-[A-Za-z0-9]{16,}\b/ },
  { name: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "AWS temporary key", regex: /\bASIA[0-9A-Z]{16}\b/ },
  {
    name: "AWS secret access key",
    regex: /aws_secret_access_key\s*[=:]\s*['"]?[A-Za-z0-9/+=]{40}\b/i,
  },
  { name: "GitHub token", regex: /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{36,}\b/ },
  { name: "GitHub fine-grained token", regex: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/ },
  { name: "Google OAuth Client Secret", regex: /\bGOCSPX-[A-Za-z0-9_-]{16,}\b/ },
  { name: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Google OAuth access token", regex: /\bya29\.[0-9A-Za-z_-]{20,}\b/ },
  { name: "Google refresh token", regex: /\b1\/\/0[0-9A-Za-z_-]{30,}\b/ },
  {
    name: "Private Key Block",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/,
  },
];

// Recursively collect non-symlink files when scanning a non-git directory
function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walkFiles(full, out);
    else if (st.isFile()) out.push(full);
  }
  return out;
}

// Collect tracked files via git ls-files when rootDir is a git repository or worktree
function collectCandidateFiles(rootDir: string): string[] {
  if (existsSync(join(rootDir, ".git"))) {
    const raw = execFileSync("git", ["ls-files", "-z"], { cwd: rootDir });
    const entries = raw.toString("utf8").split("\0").filter(Boolean);
    const files: string[] = [];
    for (const entry of entries) {
      const full = join(rootDir, entry);
      if (!existsSync(full)) continue;
      const st = lstatSync(full);
      if (st.isSymbolicLink() || !st.isFile()) continue;
      files.push(full);
    }
    return files;
  }
  return walkFiles(rootDir);
}

// Detect binary files by checking for NUL bytes in the leading 8 KiB
function isBinaryBuffer(buf: Buffer): boolean {
  return buf.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

// Scan text files for accidental secret patterns
export function scanSecrets(rootDir: string = DEFAULT_ROOT): string[] {
  const findings: string[] = [];
  for (const file of collectCandidateFiles(rootDir)) {
    const rel = relative(rootDir, file).replace(/\\/g, "/");
    if (SKIP_FILES.has(rel)) continue;

    const raw = readFileSync(file);
    if (isBinaryBuffer(raw)) continue;

    const lines = raw.toString("utf8").split("\n");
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
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("secretScan.script")) {
  const findings = scanSecrets(DEFAULT_ROOT);
  if (findings.length > 0) {
    process.stderr.write(`Secret scan FAILED (${findings.length} finding(s)):\n`);
    for (const f of findings) process.stderr.write(`  - ${f}\n`);
    process.exit(1);
  }
  process.stdout.write("Secret scan passed (0 findings).\n");
}
