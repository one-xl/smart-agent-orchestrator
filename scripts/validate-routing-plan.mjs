import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const defaultGroupsManifest = path.join(skillRoot, "references", "agent-groups.json");
const defaultCapabilities = path.join(skillRoot, "references", "agent-capabilities.json");
const phaseOrder = ["plan", "discover", "implement", "review", "validate"];
const codeDomains = new Set(["frontend", "backend", "data", "mobile", "ai", "game", "iot", "gis", "security", "testing", "devops"]);

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function hash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function equivalentSets(left, right) {
  const normalizedLeft = [...new Set(left)];
  const normalizedRight = [...new Set(right)];
  return normalizedLeft.length === normalizedRight.length && normalizedLeft.every((item) => normalizedRight.includes(item));
}

function isWorkspaceRelative(scope) {
  const normalized = String(scope || "").replace(/\\/g, "/").replace(/^\.\//, "");
  return Boolean(normalized) && normalized !== "." && !path.posix.isAbsolute(normalized) && !path.win32.isAbsolute(normalized)
    && !/^[A-Za-z]:/.test(normalized) && !/[*?{}[\]]/.test(normalized)
    && !normalized.split("/").some((part) => part === "." || part === "..");
}

function scopesOverlap(left, right) {
  const normalize = (value) => String(value).replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const a = normalize(left);
  const b = normalize(right);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function isCodeChange(profile) {
  return Boolean(profile?.write) && (profile?.domains || []).some((domain) => codeDomains.has(domain));
}

function isContextDomain(profile, domain) {
  if (profile.testingFocused && domain !== "testing" && codeDomains.has(domain)) return true;
  return Boolean(profile.write) && (profile.domains || []).some((candidate) => codeDomains.has(candidate)) && ["design", "product", "legal"].includes(domain);
}

function levelNumber(level) {
  return Number.parseInt(String(level || "L0").slice(1), 10) || 0;
}

const planArg = readOption("--plan");
const catalogArg = readOption("--catalog");
const runtimeArg = readOption("--runtime");
const groupsArg = readOption("--groups-manifest", defaultGroupsManifest);
const capabilitiesArg = readOption("--capabilities", defaultCapabilities);
const mode = readOption("--mode", "routing");
if (!planArg || !catalogArg || !["routing", "execution"].includes(mode)) {
  console.error("Usage: node validate-routing-plan.mjs --plan <plan.json> --catalog <catalog.json> [--groups-manifest <agent-groups.json>] [--capabilities <agent-capabilities.json>] [--runtime <.codex/agents>] [--mode routing|execution]");
  process.exit(2);
}

const plan = JSON.parse(fs.readFileSync(path.resolve(planArg), "utf8"));
const catalog = JSON.parse(fs.readFileSync(path.resolve(catalogArg), "utf8"));
const groupsManifest = JSON.parse(fs.readFileSync(path.resolve(groupsArg), "utf8"));
const capabilities = JSON.parse(fs.readFileSync(path.resolve(capabilitiesArg), "utf8"));
const catalogById = new Map((catalog.agents || []).map((agent) => [agent.id, agent]));
const knownGroups = new Set(Object.keys(groupsManifest.groups || {}));
const issues = [];
const profile = plan.profile || {};
const phases = Array.isArray(plan.phases) ? plan.phases : [];
const required = Array.isArray(plan.requiredCapabilities) ? plan.requiredCapabilities : [];
const uncovered = Array.isArray(plan.uncoveredCapabilities) ? plan.uncoveredCapabilities : [];
const selection = plan.groupSelection || {};
const primaryGroups = Array.isArray(selection.primaryGroups) ? selection.primaryGroups : [];
const supportingGroups = Array.isArray(selection.supportingGroups) ? selection.supportingGroups : [];
const declaredGroups = unique([...primaryGroups, ...supportingGroups]);
const gates = Array.isArray(plan.gates) ? plan.gates : [];
const assignments = [];
const assignmentByNode = new Map();
const slots = new Map();
const writerScopes = [];
const promptBindings = plan.promptBindings && typeof plan.promptBindings === "object" ? plan.promptBindings : {};

if (plan.schemaVersion !== 2) issues.push("Routing plan must use schemaVersion 2.");
if (!Array.isArray(selection.evidence)) issues.push("groupSelection.evidence must be an array.");
for (const group of declaredGroups) {
  if (!knownGroups.has(group)) issues.push(`Unknown group in groupSelection: ${group}`);
}
if (profile.level !== "L0" && !declaredGroups.length) issues.push("Non-L0 workflow must declare at least one source group.");
if (uncovered.length) issues.push(`Uncovered capabilities: ${uncovered.map((entry) => entry.slot || "<missing>").join(", ")}`);
for (const entry of uncovered) {
  if (!entry.slot || !Array.isArray(entry.sourceGroups) || !Array.isArray(entry.evidence) || !Array.isArray(entry.candidates)) {
    issues.push("Each uncovered capability must include slot, sourceGroups, evidence, and candidates.");
  }
}
if (profile.level !== "L0" && !phases.length) issues.push("Non-L0 workflow must contain at least one phase.");
if (profile.level === "L0" && (phases.length || (plan.selectedAgentIds || []).length)) issues.push("L0 workflow cannot contain delegated nodes.");
if (profile.level === "L0" && profile.write) issues.push("L0 workflow cannot contain a write operation.");
if (!Array.isArray(plan.gates)) issues.push("gates must be an array.");
const gateIds = new Set();
for (const gate of gates) {
  if (!gate?.id || !gate?.type || !Array.isArray(gate.before)) {
    issues.push("Each gate must include id, type, and before.");
    continue;
  }
  if (gateIds.has(gate.id)) issues.push(`Duplicate gate: ${gate.id}.`);
  gateIds.add(gate.id);
}

let lastPhaseIndex = -1;
for (const phase of phases) {
  const phaseIndex = phaseOrder.indexOf(phase.name);
  if (phaseIndex < 0) issues.push(`Unknown workflow phase: ${phase.name || "<missing>"}`);
  if (phaseIndex >= 0 && phaseIndex < lastPhaseIndex) issues.push(`Phase order is invalid at: ${phase.name}`);
  if (phaseIndex >= 0) lastPhaseIndex = phaseIndex;
  if (!Array.isArray(phase.agents) || !phase.agents.length) {
    issues.push(`Phase '${phase.name || "<unnamed>"}' has no agents.`);
    continue;
  }

  for (const agent of phase.agents) {
    const node = `${phase.name}/${agent.id || "<missing>"}`;
    if (assignmentByNode.has(node)) issues.push(`Duplicate workflow node: ${node}`);
    assignmentByNode.set(node, { ...agent, phase: phase.name, phaseIndex, node });
    assignments.push({ ...agent, phase: phase.name, phaseIndex, node });
    if (!agent.id || !catalogById.has(agent.id)) {
      issues.push(`Unknown catalog agent: ${agent.id || "<missing>"}`);
      continue;
    }
    if (!Array.isArray(agent.slots) || !agent.slots.length) issues.push(`Agent ${agent.id} has no assigned capability slot.`);
    if (!Array.isArray(agent.sourceGroups) || !agent.sourceGroups.length) {
      issues.push(`Agent ${agent.id} has no sourceGroups.`);
    } else {
      const canonical = groupsManifest.byAgent?.[agent.id]?.groups || [];
      if (!canonical.length) issues.push(`Agent ${agent.id} is absent from the source groups manifest.`);
      if (agent.sourceGroups.some((group) => !canonical.includes(group))) {
        issues.push(`Agent ${agent.id} claims a source group outside its original group membership.`);
      }
      if (declaredGroups.length && !agent.sourceGroups.some((group) => declaredGroups.includes(group))) {
        issues.push(`Agent ${agent.id} is not represented by the declared group selection.`);
      }
      if (selection.strict && agent.sourceGroups.some((group) => !declaredGroups.includes(group))) {
        issues.push(`Strict group selection cannot include undeclared source group '${agent.sourceGroups.find((group) => !declaredGroups.includes(group))}' for ${agent.id}.`);
      }
    }
    const binding = agent.promptBinding;
    const expectedHash = groupsManifest.byAgent?.[agent.id]?.promptSha256;
    if (!binding || binding.mode !== "codex-custom-agent" || binding.agentType !== agent.id || binding.sha256 !== expectedHash
      || binding.sourceFile !== `assets/codex-agents/${agent.id}.toml` || binding.runtimeFile !== `.codex/agents/${agent.id}.toml`) {
      issues.push(`Agent ${agent.id} lacks a valid exact prompt binding.`);
    }
    if (JSON.stringify(promptBindings[agent.id]) !== JSON.stringify(binding)) {
      issues.push(`Top-level prompt binding does not match phase binding for ${agent.id}.`);
    }
    if (runtimeArg) {
      const runtimeFile = path.join(path.resolve(runtimeArg), `${agent.id}.toml`);
      if (!fs.existsSync(runtimeFile)) {
        issues.push(`Agent is not installed in runtime directory: ${agent.id}`);
      } else if (expectedHash && hash(runtimeFile) !== expectedHash) {
        issues.push(`Runtime agent prompt hash does not match the routing binding: ${agent.id}`);
      }
    }
    if (phase.parallel && String(agent.access || "").startsWith("write")) {
      issues.push(`Parallel phase '${phase.name || "<unnamed>"}' contains a write-capable agent: ${agent.id}`);
    }
    const writer = String(agent.access || "").startsWith("write");
    if (writer) {
      const scope = Array.isArray(agent.writeScope) ? agent.writeScope : [];
      const blocked = Array.isArray(agent.blockedBy) ? agent.blockedBy : [];
      if (mode === "execution" && (!scope.length || blocked.length)) {
        issues.push(`Execution-ready writer ${agent.id} must have resolved writeScope and no blockedBy state.`);
      }
      if (mode === "routing" && !scope.length && !blocked.length) {
        issues.push(`Routing-stage writer ${agent.id} must either declare writeScope or be explicitly blocked pending scope resolution.`);
      }
      for (const scopeEntry of scope) {
        if (!isWorkspaceRelative(scopeEntry)) {
          issues.push(`Write scope is not workspace-relative for ${agent.id}: ${scopeEntry}`);
          continue;
        }
        for (const existing of writerScopes) {
          if (existing.node !== node && scopesOverlap(existing.scope, scopeEntry)) {
            issues.push(`Overlapping write scope '${scopeEntry}' between ${existing.node} and ${node}.`);
          }
        }
        writerScopes.push({ node, scope: scopeEntry });
      }
    } else if (Array.isArray(agent.writeScope) && agent.writeScope.length) {
      issues.push(`Read-only agent ${agent.id} cannot declare writeScope.`);
    }
    if (!Array.isArray(agent.dependsOn)) issues.push(`Agent ${agent.id} must declare dependsOn as an array.`);
    for (const slot of agent.slots || []) {
      if (slots.has(slot)) issues.push(`Capability slot is assigned more than once: ${slot}`);
      slots.set(slot, { ...agent, phase: phase.name, phaseIndex, node });
    }
  }
}

for (const assignment of assignments) {
  for (const dependency of assignment.dependsOn || []) {
    const target = assignmentByNode.get(dependency);
    if (!target) {
      issues.push(`Unknown dependency '${dependency}' for ${assignment.node}.`);
      continue;
    }
    if (target.phaseIndex > assignment.phaseIndex) issues.push(`Dependency cannot point to a later phase: ${dependency} -> ${assignment.node}.`);
    if (target.phaseIndex === assignment.phaseIndex && phases.find((phase) => phase.name === assignment.phase)?.parallel) {
      issues.push(`A parallel phase cannot contain an internal dependency: ${dependency} -> ${assignment.node}.`);
    }
  }
}

const visiting = new Set();
const visited = new Set();
function visit(node) {
  if (visited.has(node)) return;
  if (visiting.has(node)) {
    issues.push(`Dependency cycle detected at ${node}.`);
    return;
  }
  visiting.add(node);
  for (const dependency of assignmentByNode.get(node)?.dependsOn || []) visit(dependency);
  visiting.delete(node);
  visited.add(node);
}
for (const node of assignmentByNode.keys()) visit(node);

const dag = plan.dependencyDag || {};
if (!Array.isArray(dag.nodes) || !equivalentSets(unique(dag.nodes), [...assignmentByNode.keys()])) {
  issues.push("dependencyDag.nodes must exactly match phase assignment nodes.");
}
const expectedEdges = new Set(assignments.flatMap((assignment) => (assignment.dependsOn || []).map((from) => `${from}->${assignment.node}`)));
const actualEdges = new Set((dag.edges || []).map((edge) => `${edge.from}->${edge.to}`));
if (!equivalentSets([...expectedEdges], [...actualEdges])) issues.push("dependencyDag.edges must exactly match agent dependencies.");

for (const capability of required) {
  if (!capability.slot || !capability.stage || !Array.isArray(capability.sourceGroups) || !Array.isArray(capability.evidence)) {
    issues.push("Each required capability must include slot, stage, sourceGroups, and evidence.");
    continue;
  }
  const assignment = slots.get(capability.slot);
  if (!capability.agentId) {
    issues.push(`Required capability has no resolved agent: ${capability.slot}`);
    continue;
  }
  if (!assignment) {
    issues.push(`Required capability is not assigned: ${capability.slot}`);
    continue;
  }
  if (assignment.id !== capability.agentId || assignment.phase !== capability.stage) {
    issues.push(`Capability ${capability.slot} is assigned inconsistently with the plan.`);
  }
  if (capability.sourceGroups.some((group) => !(groupsManifest.byAgent?.[capability.agentId]?.groups || []).includes(group))) {
    issues.push(`Required capability ${capability.slot} claims an invalid source group.`);
  }
  if (selection.strict && capability.sourceGroups.some((group) => !declaredGroups.includes(group))) {
    issues.push(`Strict group selection cannot include an undeclared capability group for ${capability.slot}.`);
  }
}

const writerIds = new Set(assignments.filter((assignment) => String(assignment.access || "").startsWith("write")).map((assignment) => assignment.id));
const writerNodes = assignments.filter((assignment) => String(assignment.access || "").startsWith("write")).map((assignment) => assignment.node);
const unresolvedWriterNodes = assignments
  .filter((assignment) => String(assignment.access || "").startsWith("write") && (!(assignment.writeScope || []).length || (assignment.blockedBy || []).length))
  .map((assignment) => assignment.node);
const expectedExecutionReady = uncovered.length === 0 && unresolvedWriterNodes.length === 0;
if (!plan.executionReadiness || typeof plan.executionReadiness !== "object") {
  issues.push("executionReadiness must be an object.");
} else {
  if (!equivalentSets(plan.executionReadiness.unresolvedWriteNodes || [], unresolvedWriterNodes)) {
    issues.push("executionReadiness.unresolvedWriteNodes must match unresolved writer nodes.");
  }
  if (plan.executionReadiness.ready !== expectedExecutionReady) {
    issues.push("executionReadiness.ready must match plan coverage and writer scope state.");
  }
  if (typeof plan.executionReadiness.nextAction !== "string") issues.push("executionReadiness.nextAction must be a string.");
}
if (!equivalentSets(plan.selectedAgentIds || [], unique(assignments.map((assignment) => assignment.id)))) {
  issues.push("selectedAgentIds must exactly match phase assignment agent IDs.");
}
if (profile.write && !writerNodes.length) issues.push("A write workflow must contain at least one write-capable domain owner.");
for (const assignment of assignments.filter((assignment) => String(assignment.access || "").startsWith("write"))) {
  if (!assignment.sourceGroups?.some((group) => primaryGroups.includes(group))) {
    issues.push(`Write-capable agent ${assignment.id} must belong to a primary group.`);
  }
}
const expectedDeliveryDomains = (profile.domains || [])
  .filter((domain) => capabilities.domainOwners?.[domain])
  .filter((domain) => !isContextDomain(profile, domain));
if (profile.write) {
  for (const domain of expectedDeliveryDomains) {
    const assignment = slots.get(`domain:${domain}`);
    if (!assignment || !String(assignment.access || "").startsWith("write")) {
      issues.push(`Write domain '${domain}' requires a write-capable domain:${domain} owner.`);
    }
  }
  if (!expectedDeliveryDomains.length && !slots.get("domain:generic-engineering")) {
    issues.push("A write workflow without a mapped delivery domain requires domain:generic-engineering.");
  }
  for (const assignment of assignments.filter((candidate) => ["review", "validate"].includes(candidate.phase))) {
    for (const writerNode of writerNodes) {
      if (!(assignment.dependsOn || []).includes(writerNode)) {
        issues.push(`Post-write node ${assignment.node} must depend on writer ${writerNode}.`);
      }
    }
  }
}
if (!equivalentSets(Object.keys(promptBindings).sort(), unique(assignments.map((assignment) => assignment.id)).sort())) {
  issues.push("promptBindings must contain exactly one binding for every selected agent.");
}
for (const capability of required.filter((capability) => capability.independent && capability.agentId)) {
  if (writerIds.has(capability.agentId)) issues.push(`Independent capability ${capability.slot} cannot be owned by a writer: ${capability.agentId}`);
}
const hasSlot = (prefix) => [...slots.keys()].some((slot) => slot === prefix || slot.startsWith(prefix));
const codeChange = isCodeChange(profile);
if (codeChange && levelNumber(profile.level) >= 2) {
  if (!hasSlot("quality:code-review")) issues.push("L2+ code change requires an independent quality:code-review slot.");
  if (![...slots.keys()].some((slot) => slot.startsWith("quality:") && slot !== "quality:code-review")) {
    issues.push("L2+ code change requires an independent post-change validation slot.");
  }
}
if (levelNumber(profile.level) >= 3 && !hasSlot("governance:orchestration")) issues.push("L3/L4 workflow requires governance:orchestration.");
if ((profile.risks || []).includes("security") && !hasSlot("risk:security")) issues.push("Security risk requires risk:security.");
if ((profile.risks || []).includes("privacy") && !hasSlot("risk:privacy")) issues.push("Privacy risk requires risk:privacy.");
if ((profile.risks || []).includes("legal") && !hasSlot("risk:legal-compliance")) issues.push("Legal risk requires risk:legal-compliance.");
if ((profile.risks || []).includes("production") && (!hasSlot("risk:release-engineering") || !hasSlot("risk:reliability"))) {
  issues.push("Production risk requires release-engineering and reliability slots.");
}
if (profile.domains?.includes("backend") && codeChange && levelNumber(profile.level) >= 2 && !hasSlot("quality:api-validation")) {
  issues.push("Backend behavior change requires quality:api-validation.");
}
if (mode === "execution" && !expectedExecutionReady) issues.push("Execution validation requires resolved coverage and writer scopes.");
function requireGate(id, type, before, requiredSlot) {
  const gate = gates.find((candidate) => candidate.id === id);
  if (!gate) {
    issues.push(`Missing required gate: ${id}.`);
    return;
  }
  if (gate.type !== type) issues.push(`Gate ${id} must have type '${type}'.`);
  if (before && !gate.before.includes(before)) issues.push(`Gate ${id} must apply before '${before}'.`);
  if (requiredSlot && !gate.requiredSlots?.includes(requiredSlot)) issues.push(`Gate ${id} must require slot '${requiredSlot}'.`);
}
if ((profile.risks || []).includes("production")) requireGate("approval:production", "approval", "implement");
if ((profile.risks || []).includes("destructive")) requireGate("approval:destructive", "approval", "implement");
if ((profile.risks || []).includes("external")) requireGate("approval:external", "approval", "implement");
if ((profile.risks || []).includes("security")) requireGate("review:security", "completion", "completion", "risk:security");
if (uncovered.length) requireGate("coverage:unresolved", "block", "dispatch");
if (unresolvedWriterNodes.length) {
  requireGate("scope:unresolved", "block", "dispatch");
}

console.log(JSON.stringify({ mode, valid: issues.length === 0, issues }, null, 2));
process.exit(issues.length === 0 ? 0 : 1);
