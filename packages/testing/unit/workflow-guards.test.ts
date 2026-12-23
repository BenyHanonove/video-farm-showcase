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

// Steps of the deploy-live job, one string per list item
function liveSteps(): string[] {
  const job = splitWorkflowJobs(readWorkflow("deploy.yml")).jobs["deploy-live"];
  assert.ok(job, "expected deploy-live job");
  return job.split(/^ {6}- /m).slice(1);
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

  it("deploy-live reads the alert email from LIVE_ENV before the deploy", () => {
    const steps = liveSteps();
    const read = steps.findIndex((step) => step.includes("name: Read alert email"));
    const deploy = steps.findIndex((step) => step.includes("npm run deploy:stage -- --stage live"));
    assert.ok(read >= 0 && read < deploy, "Read alert email must run before the live deploy");
    assert.match(
      steps[read]!,
      /run: npx tsx scripts\/syncLiveConfig\/index\.ts --print-alert-email >> "\$GITHUB_ENV"/,
    );
    assert.equal(readWorkflow("deploy.yml").includes("vars.ALERT_EMAIL"), false);
  });

  it("deploy-live syncs the live config between the deploy and the smoke test", () => {
    const steps = liveSteps();
    const credentials = steps.findIndex((step) => step.includes("configure-aws-credentials@"));
    const deploy = steps.findIndex((step) => step.includes("npm run deploy:stage -- --stage live"));
    const sync = steps.findIndex((step) => step.includes("name: Sync live config"));
    const smoke = steps.findIndex((step) => step.includes("name: Post-deploy smoke test"));
    assert.ok(credentials >= 0 && credentials < deploy && deploy < sync && sync < smoke);
    assert.match(steps[sync]!, /run: npx tsx scripts\/syncLiveConfig\/index\.ts\s*$/m);
  });

  it("LIVE_ENV reaches only the two steps that need it", () => {
    const withSecret = liveSteps().filter((step) => step.includes("secrets.LIVE_ENV"));
    assert.deepEqual(
      withSecret.map((step) => /name: (.+)/.exec(step)?.[1]),
      ["Read alert email", "Sync live config"],
    );
    for (const step of withSecret) {
      assert.match(step, /env:\s*\n\s+LIVE_ENV: \$\{\{ secrets\.LIVE_ENV \}\}/);
    }
    const all = readWorkflow("deploy.yml") + readWorkflow("ci.yml");
    assert.equal(all.match(/secrets\.LIVE_ENV/g)?.length, 2);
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
