import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(testDirectory, "..");
const verifySourceProvenance = path.join(skillRoot, "scripts", "verify-source-provenance.mjs");
const ensureProjectAgents = path.join(skillRoot, "scripts", "ensure-project-agents.mjs");
const validateExecutionReceipts = path.join(skillRoot, "scripts", "validate-execution-receipts.mjs");
const searchAgentCatalog = path.join(skillRoot, "scripts", "search-agent-catalog.mjs");
const catalog = path.join(skillRoot, "references", "agent-catalog.json");

function makeTempDirectory(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "smart-agent-orchestrator-integrity-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

function write(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, value);
}

function writeJson(file, value) {
  write(file, `${JSON.stringify(value, null, 2)}\n`);
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function runScript(script, args, cwd) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

function parseReport(result) {
  return result.stdout.trim() ? JSON.parse(result.stdout) : undefined;
}

function makeProvenanceFixture(t) {
  const directory = makeTempDirectory(t);
  const sourceRoot = path.join(directory, "source");
  const agentDir = path.join(directory, "bundled-agents");
  const markdownPath = path.join(sourceRoot, "engineering", "platform", "demo-agent.md");
  const sourceTomlPath = path.join(sourceRoot, "integrations", "codex", "agents", "demo-agent.toml");
  const bundledTomlPath = path.join(agentDir, "demo-agent.toml");
  const markdown = [
    "---",
    "name: demo-agent",
    "description: Demo agent",
    "color: blue",
    "emoji: robot",
    "---",
    "",
    "Demo source.",
    "",
  ].join("\n");
  const toml = [
    'name = "demo-agent"',
    'description = "Demo agent"',
    'developer_instructions = """',
    "Use the demo workflow.",
    '"""',
    "",
  ].join("\n");
  write(markdownPath, markdown);
  write(sourceTomlPath, toml);
  write(bundledTomlPath, toml);

  const sourceGroups = ["engineering", "engineering/platform"];
  const groups = {
    schemaVersion: 1,
    source: "agency-agents-zh",
    agentCount: 1,
    mappedAgentCount: 1,
    missing: [],
    groups: {
      engineering: ["demo-agent"],
      "engineering/platform": ["demo-agent"],
    },
    byAgent: {
      "demo-agent": {
        sourcePath: "engineering/platform/demo-agent.md",
        groups: sourceGroups,
        sourceSha256: hash(markdown),
        promptSha256: hash(toml),
      },
    },
  };
  const catalogValue = {
    agents: [{
      id: "demo-agent",
      groups: sourceGroups,
      promptSha256: hash(toml),
    }],
  };
  const groupsPath = path.join(directory, "groups.json");
  const catalogPath = path.join(directory, "catalog.json");
  writeJson(groupsPath, groups);
  writeJson(catalogPath, catalogValue);
  return { directory, sourceRoot, agentDir, groups, groupsPath, catalogValue, catalogPath };
}

function runProvenance(fixture, groupsPath = fixture.groupsPath, catalogPath = fixture.catalogPath) {
  return runScript(verifySourceProvenance, [
    "--source", fixture.sourceRoot,
    "--agent-dir", fixture.agentDir,
    "--groups", groupsPath,
    "--catalog", catalogPath,
  ], fixture.directory);
}

test("source provenance derives manifest and catalog groups from sourcePath", (t) => {
  const fixture = makeProvenanceFixture(t);
  const valid = runProvenance(fixture);
  assert.equal(valid.status, 0, valid.stdout);
  assert.equal(parseReport(valid)?.ready, true);

  const forgedManifest = JSON.parse(JSON.stringify(fixture.groups));
  forgedManifest.byAgent["demo-agent"].groups = ["forged-group"];
  forgedManifest.groups = { "forged-group": ["demo-agent"] };
  const forgedManifestPath = path.join(fixture.directory, "forged-manifest.json");
  writeJson(forgedManifestPath, forgedManifest);
  const invalidManifest = runProvenance(fixture, forgedManifestPath);
  assert.notEqual(invalidManifest.status, 0, "forged manifest groups must fail provenance validation");
  assert.match(invalidManifest.stdout, /Provenance groups do not match sourcePath/);

  const forgedCatalog = JSON.parse(JSON.stringify(fixture.catalogValue));
  forgedCatalog.agents[0].groups = ["forged-group"];
  const forgedCatalogPath = path.join(fixture.directory, "forged-catalog.json");
  writeJson(forgedCatalogPath, forgedCatalog);
  const invalidCatalog = runProvenance(fixture, fixture.groupsPath, forgedCatalogPath);
  assert.notEqual(invalidCatalog.status, 0, "forged catalog groups must fail provenance validation");
  assert.match(invalidCatalog.stdout, /Catalog groups do not match sourcePath/);
});

test("project agent installation writes the bytes whose hash was approved by the plan", (t) => {
  const directory = makeTempDirectory(t);
  const sourceDir = path.join(directory, "source");
  const project = path.join(directory, "project");
  const sourceBytes = Buffer.from([
    'name = "demo-agent"',
    'description = "Demo agent"',
    'developer_instructions = """',
    "Use the approved prompt.",
    '"""',
    "",
  ].join("\r\n"), "utf8");
  write(path.join(sourceDir, "demo-agent.toml"), sourceBytes);
  const planPath = path.join(directory, "plan.json");
  writeJson(planPath, {
    selectedAgentIds: ["demo-agent"],
    uncoveredCapabilities: [],
    executionReadiness: { ready: true },
    phases: [],
    promptBindings: {
      "demo-agent": { agentType: "demo-agent", sha256: hash(sourceBytes) },
    },
  });

  const install = runScript(ensureProjectAgents, ["--project", project, "--plan", planPath, "--source", sourceDir], directory);
  assert.equal(install.status, 0, install.stdout);
  const installedPath = path.join(project, ".codex", "agents", "demo-agent.toml");
  assert.deepEqual(readFileSync(installedPath), sourceBytes);
  assert.equal(hash(readFileSync(installedPath)), hash(sourceBytes));

  const invalidPlanPath = path.join(directory, "invalid-plan.json");
  writeJson(invalidPlanPath, {
    selectedAgentIds: ["demo-agent"],
    uncoveredCapabilities: [],
    executionReadiness: { ready: true },
    phases: [],
    promptBindings: {
      "demo-agent": { agentType: "demo-agent", sha256: "0".repeat(64) },
    },
  });
  const invalidProject = path.join(directory, "invalid-project");
  const invalidInstall = runScript(ensureProjectAgents, ["--project", invalidProject, "--plan", invalidPlanPath, "--source", sourceDir], directory);
  assert.notEqual(invalidInstall.status, 0, "installer must reject bytes that do not match the plan SHA");
  assert.equal(existsSync(path.join(invalidProject, ".codex", "agents", "demo-agent.toml")), false);
});

test("approval receipts must precede completed writers by sequence", (t) => {
  const directory = makeTempDirectory(t);
  const planPath = path.join(directory, "plan.json");
  writeJson(planPath, {
    executionReadiness: { ready: true },
    uncoveredCapabilities: [],
    profile: { risks: ["production"] },
    gates: [{ id: "approval:production", type: "approval", before: ["implement"] }],
    phases: [{
      name: "implement",
      agents: [{
        id: "demo-agent",
        slots: ["domain:backend"],
        access: "write: owned files only",
        sourceGroups: ["engineering"],
        writeScope: ["src/api/"],
        dependsOn: [],
        promptBinding: { agentType: "demo-agent", sha256: "prompt-hash" },
      }],
    }],
  });
  const receiptsPath = path.join(directory, "receipts.json");
  const payload = {
    receipts: [{
      node: "implement/demo-agent",
      agentId: "demo-agent",
      sourceGroups: ["engineering"],
      status: "completed",
      promptBinding: { agentType: "demo-agent", sha256: "prompt-hash" },
      writeScope: ["src/api/"],
      sequence: 10,
      artifacts: ["src/api/change.js"],
      evidence: [],
      remainingRisks: [],
      nextAction: "complete",
    }],
    approvals: [{ gateId: "approval:production", status: "approved", sequence: 11 }],
  };
  writeJson(receiptsPath, payload);
  const lateApproval = runScript(validateExecutionReceipts, ["--plan", planPath, "--receipts", receiptsPath], directory);
  assert.notEqual(lateApproval.status, 0, "approval recorded after the writer must fail");
  assert.match(lateApproval.stdout, /must precede completed writer/);

  payload.approvals[0].sequence = 9;
  writeJson(receiptsPath, payload);
  const approvedInTime = runScript(validateExecutionReceipts, ["--plan", planPath, "--receipts", receiptsPath], directory);
  assert.equal(approvedInTime.status, 0, approvedInTime.stdout);
  assert.equal(parseReport(approvedInTime)?.valid, true);
});

test("agent catalog search rejects non-positive limits", () => {
  for (const limit of ["0", "-1", "1.5", "not-a-number"]) {
    const result = runScript(searchAgentCatalog, ["--catalog", catalog, "--query", "frontend", "--limit", limit], skillRoot);
    assert.equal(result.status, 2, `--limit ${limit} must be rejected`);
    assert.match(result.stderr, /--limit must be a positive integer/);
  }

  const result = runScript(searchAgentCatalog, ["--catalog", catalog, "--query", "frontend", "--limit", "1"], skillRoot);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(parseReport(result).candidates.length <= 1);
});
