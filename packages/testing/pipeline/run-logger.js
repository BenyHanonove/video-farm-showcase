// Node built-ins for subprocess logging
import { spawn } from "node:child_process";
import { mkdirSync, createWriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..", "..");

// Lazily create one timestamped log directory per pipeline run
let activeRunDir = null;

export function getRunDir(label) {
  if (activeRunDir) return activeRunDir;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  activeRunDir = join(repoRoot, "logs", `${stamp}-${slug}`);
  mkdirSync(activeRunDir, { recursive: true });
  return activeRunDir;
}

// Run a command while streaming output to both console and a log file
export function runLogged(section, name, command, args, options = {}) {
  const dir = getRunDir("pipeline");
  const sectionDir = join(dir, section);
  mkdirSync(sectionDir, { recursive: true });
  const logFile = join(sectionDir, `${name}.log`);
  const stream = createWriteStream(logFile, { flags: "a" });

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: ["inherit", "pipe", "pipe"],
      shell: false,
    });

    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      stream.write(chunk);
      options.onOutput?.(chunk.toString());
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      stream.write(chunk);
      options.onOutput?.(chunk.toString());
    });
    child.on("close", (code) => {
      stream.end();
      resolve(code === 0);
    });
    child.on("error", (err) => {
      stream.write(`${err.message}\n`);
      stream.end();
      resolve(false);
    });
  });
}
