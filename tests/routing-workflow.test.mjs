import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(testDirectory, "..");
const composeWorkflow = path.join(skillRoot, "scripts", "compose-workflow.mjs");
const validateRoutingPlan = path.join(skillRoot, "scripts", "validate-routing-plan.mjs");
const validateExecutionReceipts = path.join(skillRoot, "scripts", "validate-execution-receipts.mjs");
const ensureProjectAgents = path.join(skillRoot, "scripts", "ensure-project-agents.mjs");
const readAgentPrompt = path.join(skillRoot, "scripts", "read-agent-prompt.mjs");
const catalog = path.join(skillRoot, "references", "agent-catalog.json");
const groupsManifestPath = path.join(skillRoot, "references", "agent-groups.json");
const groupsManifest = JSON.parse(readFileSync(groupsManifestPath, "utf8"));

function makeTempDirectory(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "smart-agent-orchestrator-test-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function runScript(script, args, cwd) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
  });

  if (result.error) throw result.error;
  return result;
}

function composePlan(t, { task, profile, args = [] }) {
  const directory = makeTempDirectory(t);
  const output = path.join(directory, "routing-plan.json");
  const command = ["--task", task, "--output", output, ...args];

  if (profile) {
    const profilePath = path.join(directory, "profile.json");
    writeJson(profilePath, profile);
    command.push("--profile", profilePath);
  }

  const result = runScript(composeWorkflow, command, directory);
  assert.ok(existsSync(output), `compose-workflow did not write ${output}: ${result.stderr}`);
  return { directory, output, plan: JSON.parse(readFileSync(output, "utf8")), result };
}

function validatePlan(directory, planPath, mode) {
  const result = runScript(validateRoutingPlan, [
    "--plan", planPath,
    "--catalog", catalog,
    "--groups-manifest", groupsManifestPath,
    "--mode", mode,
  ], directory);
  const stdout = result.stdout.trim();
  return { result, report: stdout ? JSON.parse(stdout) : undefined };
}

function validateReceipts(directory, planPath, receiptsPath) {
  const result = runScript(validateExecutionReceipts, ["--plan", planPath, "--receipts", receiptsPath], directory);
  const stdout = result.stdout.trim();
  return { result, report: stdout ? JSON.parse(stdout) : undefined };
}

function validateRuntimePlan(directory, planPath) {
  const result = runScript(validateRoutingPlan, [
    "--plan", planPath,
    "--catalog", catalog,
    "--groups-manifest", groupsManifestPath,
    "--runtime", path.join(directory, ".codex", "agents"),
    "--mode", "execution",
  ], directory);
  const stdout = result.stdout.trim();
  return { result, report: stdout ? JSON.parse(stdout) : undefined };
}

function assignments(plan) {
  return (plan.phases || []).flatMap((phase) =>
    (phase.agents || []).map((agent) => ({ ...agent, phase: phase.name })),
  );
}

function assignmentForSlot(plan, slot) {
  return assignments(plan).find((agent) => (agent.slots || []).includes(slot));
}

function nodeName(assignment) {
  return `${assignment.phase}/${assignment.id}`;
}

function assertPlanContract(plan) {
  assert.ok(plan.profile && typeof plan.profile === "object", "plan must include profile");
  assert.ok(plan.groupSelection && typeof plan.groupSelection === "object", "plan must include groupSelection");
  assert.ok(Array.isArray(plan.groupSelection.primaryGroups), "groupSelection.primaryGroups must be an array");
  assert.ok(Array.isArray(plan.groupSelection.supportingGroups), "groupSelection.supportingGroups must be an array");
  assert.ok(plan.promptBindings && typeof plan.promptBindings === "object", "plan must include promptBindings audit index");
  assert.ok(plan.dependencyDag && typeof plan.dependencyDag === "object", "plan must include dependencyDag");
  assert.ok(Array.isArray(plan.dependencyDag.nodes), "dependencyDag.nodes must be an array");
  assert.ok(Array.isArray(plan.dependencyDag.edges), "dependencyDag.edges must be an array");
}

function assertAcyclicDependencyDag(plan) {
  const nodes = new Set(plan.dependencyDag.nodes);
  const indegree = new Map([...nodes].map((node) => [node, 0]));
  const outgoing = new Map([...nodes].map((node) => [node, []]));

  for (const edge of plan.dependencyDag.edges) {
    assert.ok(nodes.has(edge.from), `DAG edge source must be declared: ${edge.from}`);
    assert.ok(nodes.has(edge.to), `DAG edge target must be declared: ${edge.to}`);
    outgoing.get(edge.from).push(edge.to);
    indegree.set(edge.to, indegree.get(edge.to) + 1);
  }

  const queue = [...nodes].filter((node) => indegree.get(node) === 0);
  let visited = 0;
  while (queue.length) {
    const node = queue.shift();
    visited += 1;
    for (const target of outgoing.get(node)) {
      const remaining = indegree.get(target) - 1;
      indegree.set(target, remaining);
      if (remaining === 0) queue.push(target);
    }
  }
  assert.equal(visited, nodes.size, "dependencyDag must not contain a cycle");

  for (const assignment of assignments(plan)) {
    const name = nodeName(assignment);
    assert.ok(nodes.has(name), `assignment must be represented in dependencyDag: ${name}`);
    assert.ok(assignment.promptBinding && typeof assignment.promptBinding === "object", `assignment must bind an exact prompt: ${name}`);
    for (const dependency of assignment.dependsOn || []) {
      assert.ok(nodes.has(dependency), `dependsOn target must be declared in dependencyDag: ${dependency}`);
    }
  }
}

function assertManifestGroupMembership(plan) {
  const records = [
    ...assignments(plan).map((assignment) => ({ id: assignment.id, sourceGroups: assignment.sourceGroups })),
    ...(plan.requiredCapabilities || []).map((capability) => ({
      id: capability.agentId,
      sourceGroups: capability.sourceGroups,
    })),
  ];

  for (const record of records) {
    if (!record.id) continue;
    const manifestEntry = groupsManifest.byAgent[record.id];
    assert.ok(manifestEntry, `agent must exist in group manifest: ${record.id}`);
    assert.ok(Array.isArray(record.sourceGroups) && record.sourceGroups.length > 0, `agent must retain sourceGroups: ${record.id}`);
    for (const sourceGroup of record.sourceGroups) {
      assert.ok(
        manifestEntry.groups.includes(sourceGroup),
        `${record.id} cannot claim non-manifest source group ${sourceGroup}`,
      );
    }
  }
}

function assertResolvedWriterScopes(plan) {
  const owners = new Map();
  for (const assignment of assignments(plan)) {
    if (!String(assignment.access || "").startsWith("write")) continue;
    assert.ok(Array.isArray(assignment.writeScope) && assignment.writeScope.length > 0, `${assignment.id} must have a resolved writeScope`);
    for (const scope of assignment.writeScope) {
      assert.ok(!owners.has(scope), `writeScope ${scope} cannot be shared by ${owners.get(scope)} and ${assignment.id}`);
      owners.set(scope, assignment.id);
    }
  }
}

function assertValid(planPath, directory, mode) {
  const validation = validatePlan(directory, planPath, mode);
  assert.equal(validation.result.status, 0, `${mode} validation failed: ${validation.result.stderr}\n${validation.result.stdout}`);
  assert.equal(validation.report?.valid, true, `${mode} validator must report valid`);
}

test("L0 local content task produces an empty, valid routing plan", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Summarize the project documentation without changing files",
    profile: {
      level: "L0",
      class: "content",
      domains: ["documentation"],
      write: false,
      mode: "standard",
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assertPlanContract(plan);
  assert.deepEqual(plan.phases, []);
  assert.deepEqual(plan.selectedAgentIds, []);
  assert.deepEqual(plan.dependencyDag.nodes, []);
  assert.deepEqual(plan.dependencyDag.edges, []);
  assertValid(output, directory, "routing");
  assertValid(output, directory, "execution");

});

test("L1 read-only investigation stays with one domain advisor", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Investigate a frontend rendering regression without changing code",
    profile: {
      level: "L1",
      class: "investigation",
      domains: ["frontend"],
      write: false,
      mode: "standard",
    },
    args: ["--groups", "engineering"],
  });

  assert.equal(result.status, 0, result.stderr);
  assertPlanContract(plan);
  assert.equal(plan.selectedAgentIds.length, 1);
  const selected = assignments(plan);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].phase, "discover");
  assert.equal(selected[0].access, "read-only");
  assert.ok((selected[0].slots || []).includes("domain:frontend"));
  assert.deepEqual(plan.groupSelection.primaryGroups, ["engineering"]);
  assertManifestGroupMembership(plan);
  assertAcyclicDependencyDag(plan);
  assertValid(output, directory, "routing");
});

test("test-only work remains narrow, but feature delivery with coverage retains its implementation owner", (t) => {
  const testOnly = composePlan(t, { task: "Add unit tests for a React component" });
  assert.equal(testOnly.result.status, 0, testOnly.result.stderr);
  assert.equal(testOnly.plan.profile.level, "L1");
  assert.ok(assignmentForSlot(testOnly.plan, "domain:testing"));
  assert.equal(assignmentForSlot(testOnly.plan, "domain:frontend"), undefined);

  for (const task of ["Add unit test coverage for the backend API", "Add a test for the React settings page"]) {
    const targetedTest = composePlan(t, { task });
    assert.equal(targetedTest.result.status, 0, targetedTest.result.stderr);
    assert.equal(targetedTest.plan.profile.level, "L1", task);
    assert.ok(assignmentForSlot(targetedTest.plan, "domain:testing"), task);
  }

  const featureWithTests = composePlan(t, { task: "Implement a React settings page and add test coverage" });
  assert.equal(featureWithTests.result.status, 0, featureWithTests.result.stderr);
  assert.ok(["L2", "L3", "L4"].includes(featureWithTests.plan.profile.level));
  assert.ok(assignmentForSlot(featureWithTests.plan, "domain:frontend"));
  assert.ok(assignmentForSlot(featureWithTests.plan, "domain:testing"));
  assert.ok(assignmentForSlot(featureWithTests.plan, "quality:code-review"));
  assertValid(featureWithTests.output, featureWithTests.directory, "routing");
});

test("a writer promoted from a supporting group becomes a primary group owner", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Add unit tests for a React component",
    profile: { level: "L1", class: "implementation", domains: ["frontend", "testing"], write: true },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing"],
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(plan.groupSelection.primaryGroups.includes("testing"));
  assert.ok(!plan.groupSelection.supportingGroups.includes("testing"));
  assertValid(output, directory, "routing");
});

test("L2 frontend and backend change binds review and API validation after scoped writers", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Implement a React settings page and its Node API, then run API regression tests",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["frontend", "backend"],
      write: true,
      mode: "standard",
      writeScopes: {
        default: ["src/fallback/"],
        frontend: ["src/client-domain/"],
        "domain:frontend": ["src/client-slot/"],
        "engineering-frontend-developer": ["src/client-agent/"],
        backend: ["src/api/"],
      },
    },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing"],
  });

  assert.equal(result.status, 0, result.stderr);
  assertPlanContract(plan);
  const frontend = assignmentForSlot(plan, "domain:frontend");
  const backend = assignmentForSlot(plan, "domain:backend");
  const codeReview = assignmentForSlot(plan, "quality:code-review");
  const apiValidation = assignmentForSlot(plan, "quality:api-validation");
  assert.ok(frontend, "L2 plan must assign a frontend owner");
  assert.ok(backend, "L2 plan must assign a backend owner");
  assert.ok(codeReview, "L2 code change must include an independent code review");
  assert.ok(apiValidation, "L2 backend change must include independent API validation");
  assert.notEqual(codeReview.id, frontend.id);
  assert.notEqual(codeReview.id, backend.id);
  assert.notEqual(apiValidation.id, frontend.id);
  assert.notEqual(apiValidation.id, backend.id);
  assert.deepEqual(frontend.writeScope, ["src/client-agent/"], "agent-specific writeScopes must override slot, domain, and default scopes");
  assert.deepEqual(backend.writeScope, ["src/api/"], "domain writeScopes must override the default scope");
  assertResolvedWriterScopes(plan);
  assertManifestGroupMembership(plan);
  assertAcyclicDependencyDag(plan);

  const writerNodes = assignments(plan)
    .filter((assignment) => String(assignment.access || "").startsWith("write"))
    .map(nodeName);
  for (const independentAssignment of [codeReview, apiValidation]) {
    assert.ok(
      writerNodes.every((writer) => (independentAssignment.dependsOn || []).includes(writer)),
      `${independentAssignment.id} must wait for every writer`,
    );
  }

  assertValid(output, directory, "routing");
  assertValid(output, directory, "execution");

  const prematureQuality = JSON.parse(JSON.stringify(plan));
  for (const assignment of prematureQuality.phases.flatMap((phase) => phase.agents).filter((assignment) => (assignment.slots || []).some((slot) => slot.startsWith("quality:")))) {
    assignment.dependsOn = [];
  }
  prematureQuality.dependencyDag.edges = [];
  const prematureQualityPath = path.join(directory, "premature-quality-plan.json");
  writeJson(prematureQualityPath, prematureQuality);
  const prematureValidation = validatePlan(directory, prematureQualityPath, "execution");
  assert.notEqual(prematureValidation.result.status, 0, "quality gates must wait for every writer");

  const missingBackend = JSON.parse(JSON.stringify(plan));
  const backendNode = nodeName(backend);
  for (const phase of missingBackend.phases) {
    phase.agents = phase.agents.filter((agent) => agent.id !== backend.id);
    for (const agent of phase.agents) agent.dependsOn = (agent.dependsOn || []).filter((node) => node !== backendNode);
  }
  missingBackend.requiredCapabilities = missingBackend.requiredCapabilities.filter((capability) => capability.slot !== "domain:backend");
  delete missingBackend.coverage["domain:backend"];
  delete missingBackend.promptBindings[backend.id];
  missingBackend.selectedAgentIds = missingBackend.selectedAgentIds.filter((id) => id !== backend.id);
  missingBackend.dependencyDag.nodes = missingBackend.dependencyDag.nodes.filter((node) => node !== backendNode);
  missingBackend.dependencyDag.edges = missingBackend.dependencyDag.edges.filter((edge) => edge.from !== backendNode && edge.to !== backendNode);
  const missingBackendPath = path.join(directory, "missing-backend-owner-plan.json");
  writeJson(missingBackendPath, missingBackend);
  const missingBackendValidation = validatePlan(directory, missingBackendPath, "execution");
  assert.notEqual(missingBackendValidation.result.status, 0, "a code profile cannot remove its backend writer and remain valid");
});

test("routing mode permits an explicitly blocked writer while execution mode requires a resolved scope", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Implement a backend API change and independently validate it",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["backend"],
      write: true,
      mode: "standard",
    },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing"],
  });

  assert.equal(result.status, 0, result.stderr);
  const writer = assignmentForSlot(plan, "domain:backend");
  assert.ok(writer, "plan must contain the backend writer");
  assert.deepEqual(writer.writeScope, []);
  assert.ok(writer.blockedBy?.length, "an unresolved writer must be explicitly blocked in routing mode");
  assert.equal(plan.executionReadiness.ready, false);

  const routing = validatePlan(directory, output, "routing");
  assert.equal(routing.result.status, 0, routing.result.stdout);
  assert.equal(routing.report?.valid, true);

  const forgedReadiness = JSON.parse(JSON.stringify(plan));
  forgedReadiness.executionReadiness.ready = true;
  forgedReadiness.executionReadiness.unresolvedWriteNodes = [];
  forgedReadiness.gates = forgedReadiness.gates.filter((gate) => gate.id !== "scope:unresolved");
  const forgedReadinessPath = path.join(directory, "forged-readiness-plan.json");
  writeJson(forgedReadinessPath, forgedReadiness);
  const forgedRouting = validatePlan(directory, forgedReadinessPath, "routing");
  assert.notEqual(forgedRouting.result.status, 0, "routing validation must derive readiness from actual writer state");

  const execution = validatePlan(directory, output, "execution");
  assert.notEqual(execution.result.status, 0, "execution validation must reject an unresolved writer");
  assert.equal(execution.report?.valid, false);

  const install = runScript(ensureProjectAgents, ["--project", directory, "--plan", output], directory);
  assert.notEqual(install.status, 0, "installer must reject a plan with unresolved writer scope");
});

test("L3 cross-domain legal work adds orchestration, architecture, and legal review", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Coordinate a deep frontend and backend implementation with a legal compliance review",
    profile: {
      level: "L3",
      class: "implementation",
      domains: ["frontend", "backend"],
      risks: ["legal"],
      write: true,
      mode: "deep",
      writeScopes: {
        frontend: ["src/web/"],
        backend: ["src/service/"],
      },
    },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing,support,specialized"],
  });

  assert.equal(result.status, 0, result.stderr);
  assertPlanContract(plan);
  for (const slot of [
    "governance:orchestration",
    "decision:architecture",
    "quality:code-review",
    "quality:api-validation",
    "quality:evidence",
    "risk:legal-compliance",
  ]) {
    assert.ok(assignmentForSlot(plan, slot), `L3 plan must include ${slot}`);
  }
  assertManifestGroupMembership(plan);
  assertResolvedWriterScopes(plan);
  assertAcyclicDependencyDag(plan);
  assertValid(output, directory, "routing");
  assertValid(output, directory, "execution");
});

test("strict groups leave unavailable validation uncovered and the validator rejects spoofed groups", (t) => {
  const strict = composePlan(t, {
    task: "Implement a backend API change and independently validate its behavior",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["backend"],
      write: true,
      mode: "standard",
      writeScopes: { backend: ["src/api/"] },
    },
    args: ["--groups", "engineering"],
  });

  assert.notEqual(strict.result.status, 0, "strict groups must not silently cross into testing");
  assertPlanContract(strict.plan);
  assert.ok(
    (strict.plan.uncoveredCapabilities || []).some((capability) => capability.slot === "quality:api-validation"),
    "API validation must be explicitly uncovered when testing is not an allowed group",
  );
  for (const assignment of assignments(strict.plan)) {
    for (const sourceGroup of assignment.sourceGroups || []) {
      assert.equal(sourceGroup, "engineering", "strictly selected groups cannot leak an assignment from another group");
    }
  }

  const valid = composePlan(t, {
    task: "Implement a frontend and backend change with API regression validation",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["frontend", "backend"],
      write: true,
      mode: "standard",
      writeScopes: { frontend: ["src/ui/"], backend: ["src/api/"] },
    },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing"],
  });
  assert.equal(valid.result.status, 0, valid.result.stderr);
  assertValid(valid.output, valid.directory, "routing");

  const spoofed = JSON.parse(JSON.stringify(valid.plan));
  const frontend = assignmentForSlot(spoofed, "domain:frontend");
  frontend.sourceGroups = ["testing"];
  const frontendCapability = (spoofed.requiredCapabilities || []).find((capability) => capability.slot === "domain:frontend");
  frontendCapability.sourceGroups = ["testing"];
  const spoofedPath = path.join(valid.directory, "spoofed-groups-plan.json");
  writeJson(spoofedPath, spoofed);

  const validation = validatePlan(valid.directory, spoofedPath, "routing");
  assert.notEqual(validation.result.status, 0, "validator must reject sourceGroups that do not match the manifest");
  assert.equal(validation.report?.valid, false);
});

test("README summaries are documentation content, never spatial write work", (t) => {
  const { plan, result } = composePlan(t, {
    task: "Summarize this README",
  });

  assert.equal(result.status, 0, result.stderr);
  assertPlanContract(plan);
  assert.equal(plan.profile.class, "content");
  assert.equal(plan.profile.write, false);
  assert.ok(plan.profile.domains.includes("documentation"));
  assert.ok(!plan.profile.domains.includes("spatial"), "the 'ar' substring in 'Summarize' must not select spatial computing");
  assert.equal(plan.profile.level, "L0");
  assert.deepEqual(plan.selectedAgentIds, []);
});

test("an implementation that requests review is not downgraded into a review-only task", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Fix the AI agent workflow, bind the exact agent prompts, and add independent code review and validation",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(plan.profile.class, "implementation");
  assert.equal(plan.profile.write, true);
  assert.ok(["L2", "L3", "L4"].includes(plan.profile.level));
  assert.ok(assignmentForSlot(plan, "governance:orchestration"));
  assert.ok(assignmentForSlot(plan, "quality:code-review"));
  assert.ok(assignmentForSlot(plan, "quality:model-validation"));
  const routing = validatePlan(directory, output, "routing");
  assert.equal(routing.result.status, 0, routing.result.stdout);
});

test("group-scoped specialist selection can replace a generic domain default", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "梳理增值税发票开具流程",
    profile: {
      level: "L1",
      class: "investigation",
      domains: ["finance"],
      write: false,
      mode: "standard",
    },
    args: ["--groups", "finance"],
  });

  assert.equal(result.status, 0, result.stderr);
  const owner = assignmentForSlot(plan, "domain:finance");
  assert.equal(owner?.id, "finance-invoice-manager");
  assert.deepEqual(owner?.sourceGroups, ["finance"]);
  assertValid(output, directory, "routing");
});

test("strict child-group routing does not widen groupSelection to a parent group", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Investigate a Unity gameplay architecture issue",
    profile: {
      level: "L1",
      class: "investigation",
      domains: ["game"],
      write: false,
    },
    args: ["--groups", "game-development/unity"],
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(plan.groupSelection.primaryGroups, ["game-development/unity"]);
  assert.deepEqual(plan.groupSelection.supportingGroups, []);
  for (const assignment of assignments(plan)) {
    assert.deepEqual(assignment.sourceGroups, ["game-development/unity"]);
  }
  assertValid(output, directory, "routing");
});

test("read-only domain reviews wait for their discovery evidence", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "梳理增值税发票开具与报销合规流程",
    profile: {
      level: "L2",
      class: "investigation",
      domains: ["finance", "legal"],
      risks: ["legal"],
      write: false,
      mode: "standard",
    },
    args: ["--primary-groups", "finance,legal", "--supporting-groups", "support"],
  });

  assert.equal(result.status, 0, result.stderr);
  const discoveryNodes = assignments(plan)
    .filter((assignment) => assignment.phase === "discover")
    .map(nodeName);
  const financeReview = assignmentForSlot(plan, "quality:finance-review");
  const legalReview = assignmentForSlot(plan, "risk:legal-compliance");
  assert.ok(discoveryNodes.length > 0);
  for (const review of [financeReview, legalReview]) {
    assert.ok(review, "required read-only review must exist");
    assert.ok(discoveryNodes.every((node) => review.dependsOn.includes(node)), "review must wait for discovery evidence");
  }
  assertValid(output, directory, "routing");
});

test("every non-context write domain retains its own writer", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Create a finance and marketing operating plan",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["finance", "marketing"],
      write: true,
      writeScopes: { finance: ["finance/"], marketing: ["marketing/"] },
    },
  });

  assert.equal(result.status, 0, result.stderr);
  const marketing = assignmentForSlot(plan, "domain:marketing");
  assert.ok(assignmentForSlot(plan, "domain:finance"));
  assert.ok(marketing);
  assertValid(output, directory, "execution");

  const missingMarketing = JSON.parse(JSON.stringify(plan));
  const marketingNode = nodeName(marketing);
  for (const phase of missingMarketing.phases) {
    phase.agents = phase.agents.filter((agent) => agent.id !== marketing.id);
    for (const agent of phase.agents) agent.dependsOn = (agent.dependsOn || []).filter((node) => node !== marketingNode);
  }
  missingMarketing.requiredCapabilities = missingMarketing.requiredCapabilities.filter((capability) => capability.slot !== "domain:marketing");
  delete missingMarketing.coverage["domain:marketing"];
  delete missingMarketing.promptBindings[marketing.id];
  missingMarketing.selectedAgentIds = missingMarketing.selectedAgentIds.filter((id) => id !== marketing.id);
  missingMarketing.dependencyDag.nodes = missingMarketing.dependencyDag.nodes.filter((node) => node !== marketingNode);
  missingMarketing.dependencyDag.edges = missingMarketing.dependencyDag.edges.filter((edge) => edge.from !== marketingNode && edge.to !== marketingNode);
  const missingMarketingPath = path.join(directory, "missing-marketing-owner-plan.json");
  writeJson(missingMarketingPath, missingMarketing);
  const invalid = validatePlan(directory, missingMarketingPath, "execution");
  assert.notEqual(invalid.result.status, 0, "a non-code writer cannot be removed from a multi-domain write workflow");
});

test("state-changing production, destructive, and external tasks enforce L4 gates", (t) => {
  const deployment = composePlan(t, {
    task: "Deploy the backend service to production",
    profile: {
      level: "L1",
      domains: ["backend"],
      write: true,
      mode: "standard",
      writeScopes: { backend: ["services/api/"] },
    },
  });
  assert.equal(deployment.result.status, 0, deployment.result.stderr);
  assert.equal(deployment.plan.profile.level, "L4", "a production write cannot be downgraded by profile level or standard mode");
  assert.ok(deployment.plan.gates.some((gate) => gate.id === "approval:production"));
  assertValid(deployment.output, deployment.directory, "execution");

  const missingGate = JSON.parse(JSON.stringify(deployment.plan));
  missingGate.gates = missingGate.gates.filter((gate) => gate.id !== "approval:production");
  const missingGatePath = path.join(deployment.directory, "missing-production-gate.json");
  writeJson(missingGatePath, missingGate);
  const invalidGate = validatePlan(deployment.directory, missingGatePath, "execution");
  assert.notEqual(invalidGate.result.status, 0, "validator must reject a missing required approval gate");

  const destructive = composePlan(t, { task: "Delete customer records permanently" });
  assert.equal(destructive.result.status, 0, destructive.result.stderr);
  assert.equal(destructive.plan.profile.level, "L4");
  assert.ok(destructive.plan.gates.some((gate) => gate.id === "approval:destructive"));

  const external = composePlan(t, { task: "Send a notification to an external system" });
  assert.equal(external.result.status, 0, external.result.stderr);
  assert.equal(external.plan.profile.level, "L4");
  assert.ok(external.plan.gates.some((gate) => gate.id === "approval:external"));

  const security = composePlan(t, {
    task: "Review backend authentication controls",
    profile: {
      level: "L0",
      class: "review",
      domains: ["backend"],
      risks: ["security"],
      write: false,
      mode: "standard",
    },
  });
  assert.equal(security.result.status, 0, security.result.stderr);
  assert.equal(security.plan.profile.level, "L3", "a supplied L0 cannot suppress a security hard gate");
  assert.ok(assignmentForSlot(security.plan, "governance:orchestration"));
  assert.ok(security.plan.gates.some((gate) => gate.id === "review:security"));
  assertValid(security.output, security.directory, "routing");
});

test("write scopes reject Windows absolute paths and wildcard scope guesses", (t) => {
  for (const invalidScope of ["C:\\outside", "src/**", ".", "../outside"]) {
    const directory = makeTempDirectory(t);
    const profilePath = path.join(directory, "profile.json");
    const output = path.join(directory, "plan.json");
    writeJson(profilePath, {
      level: "L1",
      class: "implementation",
      domains: ["backend"],
      write: true,
      writeScopes: { backend: [invalidScope] },
    });
    const result = runScript(composeWorkflow, [
      "--task", "Implement a backend change",
      "--profile", profilePath,
      "--output", output,
    ], directory);
    assert.notEqual(result.status, 0, `invalid write scope must fail: ${invalidScope}`);
    assert.match(result.stderr, /invalid workspace-relative path/i);
  }
});

test("profile complexity scores reject values outside the declared 0-2 range", (t) => {
  const directory = makeTempDirectory(t);
  const profilePath = path.join(directory, "profile.json");
  writeJson(profilePath, {
    class: "implementation",
    domains: ["frontend", "backend"],
    write: true,
    scores: { scope: -1 },
  });
  const result = runScript(composeWorkflow, ["--task", "Implement a frontend and backend change", "--profile", profilePath], directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /scores\.scope must be an integer from 0 to 2/i);
});

test("execution receipts must preserve agent prompt bindings and write scopes", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Implement a backend API change and independently validate it",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["backend"],
      write: true,
      mode: "standard",
      writeScopes: { backend: ["src/api/"] },
    },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing"],
  });

  assert.equal(result.status, 0, result.stderr);
  assertValid(output, directory, "execution");
  const receipts = {
    receipts: assignments(plan).map((assignment) => ({
      node: nodeName(assignment),
      agentId: assignment.id,
      sourceGroups: assignment.sourceGroups,
      status: "completed",
      promptBinding: {
        agentType: assignment.promptBinding.agentType,
        sha256: assignment.promptBinding.sha256,
      },
      ...(String(assignment.access || "").startsWith("write") ? { writeScope: assignment.writeScope } : {}),
      artifacts: [],
      evidence: [],
      remainingRisks: [],
      nextAction: "complete",
    })),
  };
  const receiptsPath = path.join(directory, "receipts.json");
  writeJson(receiptsPath, receipts);
  const valid = validateReceipts(directory, output, receiptsPath);
  assert.equal(valid.result.status, 0, valid.result.stdout);
  assert.equal(valid.report?.valid, true);

  const writerReceipt = receipts.receipts.find((receipt) => receipt.writeScope);
  writerReceipt.artifacts = ["../.env"];
  writeJson(receiptsPath, receipts);
  const invalidArtifact = validateReceipts(directory, output, receiptsPath);
  assert.notEqual(invalidArtifact.result.status, 0, "receipt validation must reject artifacts outside a writer scope");
  assert.equal(invalidArtifact.report?.valid, false);

  writerReceipt.artifacts = [];
  receipts.receipts[0].promptBinding.sha256 = "invalid";
  writeJson(receiptsPath, receipts);
  const invalid = validateReceipts(directory, output, receiptsPath);
  assert.notEqual(invalid.result.status, 0, "receipt validation must reject a forged prompt binding");
  assert.equal(invalid.report?.valid, false);
});

test("selected custom agents install and bind the exact runtime prompt", (t) => {
  const { directory, output, plan, result } = composePlan(t, {
    task: "Implement a backend API change and independently validate it",
    profile: {
      level: "L2",
      class: "implementation",
      domains: ["backend"],
      write: true,
      mode: "standard",
      writeScopes: { backend: ["src/api/"] },
    },
    args: ["--primary-groups", "engineering", "--supporting-groups", "testing"],
  });

  assert.equal(result.status, 0, result.stderr);
  const mixedArguments = runScript(ensureProjectAgents, [
    "--project", directory,
    "--plan", output,
    "--ids", "agents-orchestrator",
  ], directory);
  assert.notEqual(mixedArguments.status, 0, "installer must reject an unbound --ids injection beside a plan");

  const emptyBinding = JSON.parse(JSON.stringify(plan));
  emptyBinding.promptBindings[assignmentForSlot(emptyBinding, "domain:backend").id].sha256 = "";
  const emptyBindingPath = path.join(directory, "empty-binding-plan.json");
  writeJson(emptyBindingPath, emptyBinding);
  const emptyBindingInstall = runScript(ensureProjectAgents, ["--project", directory, "--plan", emptyBindingPath], directory);
  assert.notEqual(emptyBindingInstall.status, 0, "installer must reject an empty prompt hash");

  const install = runScript(ensureProjectAgents, ["--project", directory, "--plan", output], directory);
  assert.equal(install.status, 0, install.stderr);
  const runtimeValidation = validateRuntimePlan(directory, output);
  assert.equal(runtimeValidation.result.status, 0, runtimeValidation.result.stdout);
  assert.equal(runtimeValidation.report?.valid, true);

  const backend = assignmentForSlot(plan, "domain:backend");
  const prompt = runScript(readAgentPrompt, [
    "--id", backend.id,
    "--source", path.join(directory, ".codex", "agents"),
    "--format", "json",
  ], directory);
  assert.equal(prompt.status, 0, prompt.stderr);
  const binding = JSON.parse(prompt.stdout);
  assert.equal(binding.id, backend.id);
  assert.equal(binding.sha256, backend.promptBinding.sha256);
});
