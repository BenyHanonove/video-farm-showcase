// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

function readWorkflow(name: string): string {
  return readFileSync(join(REPO_ROOT, ".github", "workflows", name), "utf8");
}

// Split a workflow file into top-level header and individual job sections
function splitWorkflowJobs(content: string): { header: string; jobs: Record<string, string> } {
  const lines = content.split("\n");
  const jobsIdx = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIdx === -1) {
    return { header: content, jobs: {} };
  }

  const header = lines.slice(0, jobsIdx).join("\n");
  const jobs: Record<string, string> = {};
  let currentJob: string | null = null;
  let currentLines: string[] = [];

  for (const line of lines.slice(jobsIdx + 1)) {
    const match = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (match) {
      if (currentJob) jobs[currentJob] = currentLines.join("\n");
      currentJob = match[1]!;
      currentLines = [line];
    } else if (currentJob) {
      currentLines.push(line);
    }
  }
  if (currentJob) jobs[currentJob] = currentLines.join("\n");

  return { header, jobs };
}

describe("GitHub Actions workflow security guards", () => {
  it("every uses: is pinned to a 40-char sha", () => {
    for (const file of ["ci.yml", "deploy.yml"]) {
      const content = readWorkflow(file);
      const usesMatches = [...content.matchAll(/^\s*-?\s*uses:\s*(.+)$/gm)];
      assert.ok(usesMatches.length > 0, `expected uses: steps in ${file}`);
      for (const match of usesMatches) {
        const ref = match[1]!.trim();
        assert.match(
          ref,
          /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}\s+#\s+\S+$/,
          `${file}: action not pinned to 40-char SHA with tag comment: ${ref}`,
        );
      }
    }
  });

  it("id-token write only in deploy jobs", () => {
    const { header, jobs } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    assert.match(header, /permissions:\s*\n\s+contents:\s*read/);
    assert.equal(header.includes("id-token: write"), false, "top-level deploy.yml must not grant id-token: write");
    assert.ok(jobs.verify, "expected verify job");
    assert.equal(jobs.verify.includes("id-token: write"), false, "verify must not grant id-token: write");

    for (const jobName of ["deploy-dev", "deploy-live"]) {
      const job = jobs[jobName];
      assert.ok(job, `expected ${jobName} job`);
      assert.match(job, /id-token:\s*write/, `${jobName} must grant id-token: write`);
      assert.match(job, /contents:\s*read/, `${jobName} must grant contents: read`);
    }
  });

  it("deploy jobs run only from main", () => {
    const { jobs } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    for (const jobName of ["deploy-dev", "deploy-live"]) {
      const job = jobs[jobName];
      assert.ok(job, `expected ${jobName} job`);
      assert.match(
        job,
        /if:\s*github\.ref == 'refs\/heads\/main'/,
        `${jobName} must restrict execution to refs/heads/main`,
      );
    }
  });

  it("docs-only pushes do not deploy", () => {
    const { header } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    const block = /paths-ignore:\n((?:\s+- .+\n)+)/.exec(header)?.[1] ?? "";
    const ignored = [...block.matchAll(/- "(.+)"/g)].map((m) => m[1]);
    // Only documentation and the web app may be skipped; anything else listed here would stop backend code from shipping
    assert.deepEqual(ignored, ["docs/**", "diargram/**", "*.md", "apps/**"]);
  });

  it("deploy jobs install without scripts", () => {
    const { jobs } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    for (const jobName of ["deploy-dev", "deploy-live"]) {
      const job = jobs[jobName];
      assert.ok(job, `expected ${jobName} job`);
      assert.match(job, /npm ci --ignore-scripts/, `${jobName} must run npm ci --ignore-scripts`);
      assert.equal(
        /npm ci\s*$/m.test(job),
        false,
        `${jobName} must not run plain npm ci without --ignore-scripts`,
      );
    }
  });

  it("checkout disables persisted credentials", () => {
    for (const file of ["ci.yml", "deploy.yml"]) {
      const content = readWorkflow(file);
      const checkouts = content.split(/(?=- uses:\s*actions\/checkout@)/).slice(1);
      assert.ok(checkouts.length > 0, `expected actions/checkout in ${file}`);
      for (const block of checkouts) {
        const stepOnly = block.split(/\n\s+- /)[0] ?? block;
        assert.match(
          stepOnly,
          /persist-credentials:\s*false/,
          `${file}: checkout step must set persist-credentials: false`,
        );
      }
    }
  });

  it("both deploy jobs publish the render worker after deploying", () => {
    const { jobs } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    for (const stage of ["dev", "live"]) {
      const job = jobs[`deploy-${stage}`]!;
      const deploy = job.indexOf(`npm run deploy:stage -- --stage ${stage}`);
      const build = job.indexOf("npm run build:render-worker");
      assert.ok(deploy > 0 && build > deploy, `deploy-${stage} must build the worker after deploy`);
      // The machine downloads the worker from the render service's own bucket
      assert.ok(job.includes(`--name /vf/${stage}/render/assets/bucket `));
      assert.match(job, /aws s3 cp dist\/render-worker\/main\.mjs "s3:\/\/\$bucket\/worker\/main\.mjs"/);
    }
    assert.ok(jobs["deploy-dev"]!.indexOf("worker/main.mjs") < jobs["deploy-dev"]!.indexOf("npm run test:e2e"));
  });

  it("deploy-live passes ALERT_EMAIL", () => {
    const { jobs } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    assert.ok(jobs["deploy-live"], "expected deploy-live job");
    assert.match(
      jobs["deploy-live"],
      /ALERT_EMAIL:\s*\$\{\{\s*vars\.ALERT_EMAIL\s*\}\}/,
      "deploy-live must pass vars.ALERT_EMAIL",
    );
  });

  it("both deploy jobs pass WEB_ORIGINS", () => {
    const { jobs } = splitWorkflowJobs(readWorkflow("deploy.yml"));
    for (const name of ["deploy-dev", "deploy-live"]) {
      assert.match(jobs[name] ?? "", /^ {6}WEB_ORIGINS: \$\{\{ vars\.WEB_ORIGINS \}\}$/m, `${name} must pass vars.WEB_ORIGINS`);
    }
  });

  it("ci.yml declares read-only permissions", () => {
    const ci = readWorkflow("ci.yml");
    assert.match(ci, /permissions:\s*\n\s+contents:\s*read/);
    assert.equal(ci.includes("id-token: write"), false);
  });

  it(".github/CODEOWNERS and dependabot.yml exist and dependabot covers github-actions and npm", () => {
    const codeownersPath = join(REPO_ROOT, ".github", "CODEOWNERS");
    const dependabotPath = join(REPO_ROOT, ".github", "dependabot.yml");
    assert.equal(existsSync(codeownersPath), true, ".github/CODEOWNERS must exist");
    assert.equal(existsSync(dependabotPath), true, ".github/dependabot.yml must exist");

    const codeowners = readFileSync(codeownersPath, "utf8");
    assert.match(codeowners, /\*\s+@BenyHanonove/);

    const dependabot = readFileSync(dependabotPath, "utf8");
    assert.match(dependabot, /package-ecosystem:\s*["']?github-actions["']?/);
    assert.match(dependabot, /package-ecosystem:\s*["']?npm["']?/);
  });

  it("ci.yml runs npm audit --omit=dev --audit-level=high", () => {
    const ci = readWorkflow("ci.yml");
    assert.match(ci, /npm audit --omit=dev --audit-level=high/);
  });

  it("package.json aligns @aws-sdk/client-lambda with @aws-sdk/client-dynamodb", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    assert.equal(
      pkg.dependencies["@aws-sdk/client-lambda"],
      pkg.dependencies["@aws-sdk/client-dynamodb"],
    );
  });
});
