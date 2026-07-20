import fs from "node:fs";
import path from "node:path";

function readOption(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function equivalentSets(left, right) {
  const normalizedLeft = [...new Set(left)];
  const normalizedRight = [...new Set(right)];
  return normalizedLeft.length === normalizedRight.length && normalizedLeft.every((item) => normalizedRight.includes(item));
}

function isEventSequence(value) {
  return Number.isInteger(value) && value > 0;
}

function normalizeWorkspacePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function isWorkspaceRelative(value) {
  const normalized = normalizeWorkspacePath(value);
  return Boolean(normalized) && normalized !== "." && !path.posix.isAbsolute(normalized) && !path.win32.isAbsolute(normalized)
    && !/^[A-Za-z]:/.test(normalized) && !/[*?{}[\]]/.test(normalized)
    && !normalized.split("/").some((part) => part === "." || part === "..");
}

function isWithinScope(artifact, scope) {
  const candidate = normalizeWorkspacePath(artifact);
  const owner = normalizeWorkspacePath(scope);
  return candidate === owner || candidate.startsWith(`${owner}/`);
}

const planArg = readOption("--plan");
const receiptsArg = readOption("--receipts");
if (!planArg || !receiptsArg) {
  console.error("Usage: node validate-execution-receipts.mjs --plan <plan.json> --receipts <receipts.json>");
  process.exit(2);
}

const plan = JSON.parse(fs.readFileSync(path.resolve(planArg), "utf8"));
const raw = JSON.parse(fs.readFileSync(path.resolve(receiptsArg), "utf8"));
const receipts = Array.isArray(raw) ? raw : raw.receipts;
const approvals = Array.isArray(raw.approvals) ? raw.approvals : [];
const issues = [];
const assignments = (plan.phases || []).flatMap((phase) => (phase.agents || []).map((agent) => ({
  ...agent,
  phase: phase.name,
  node: `${phase.name}/${agent.id}`,
})));
const assignmentByNode = new Map(assignments.map((assignment) => [assignment.node, assignment]));
const gates = Array.isArray(plan.gates) ? plan.gates : [];

function requireGate(id, type, before, requiredSlot) {
  const gate = gates.find((candidate) => candidate.id === id);
  if (!gate) {
    issues.push(`Missing required gate: ${id}.`);
    return;
  }
  if (gate.type !== type) issues.push(`Gate ${id} must have type '${type}'.`);
  if (before && !gate.before?.includes(before)) issues.push(`Gate ${id} must apply before '${before}'.`);
  if (requiredSlot && !gate.requiredSlots?.includes(requiredSlot)) issues.push(`Gate ${id} must require slot '${requiredSlot}'.`);
}

if (!plan.executionReadiness?.ready) issues.push("Execution receipts require an execution-ready routing plan.");
if (plan.uncoveredCapabilities?.length) issues.push("Execution receipts cannot validate a plan with uncovered capabilities.");
if (!Array.isArray(plan.gates)) issues.push("gates must be an array.");
if ((plan.profile?.risks || []).includes("production")) requireGate("approval:production", "approval", "implement");
if ((plan.profile?.risks || []).includes("destructive")) requireGate("approval:destructive", "approval", "implement");
if ((plan.profile?.risks || []).includes("external")) requireGate("approval:external", "approval", "implement");
if ((plan.profile?.risks || []).includes("security")) requireGate("review:security", "completion", "completion", "risk:security");
if (!Array.isArray(receipts)) {
  issues.push("Receipts payload must be an array or an object with a receipts array.");
} else {
  const receiptByNode = new Map();
  for (const receipt of receipts) {
    if (!receipt.node || !assignmentByNode.has(receipt.node)) {
      issues.push(`Receipt references an unknown node: ${receipt.node || "<missing>"}.`);
      continue;
    }
    if (receiptByNode.has(receipt.node)) {
      issues.push(`Duplicate receipt for ${receipt.node}.`);
      continue;
    }
    receiptByNode.set(receipt.node, receipt);
    const assignment = assignmentByNode.get(receipt.node);
    if (receipt.agentId !== assignment.id) issues.push(`Receipt agent mismatch for ${receipt.node}.`);
    if (!equivalentSets([...(receipt.sourceGroups || [])].sort(), [...(assignment.sourceGroups || [])].sort())) {
      issues.push(`Receipt sourceGroups mismatch for ${receipt.node}.`);
    }
    if (receipt.promptBinding?.sha256 !== assignment.promptBinding?.sha256 || receipt.promptBinding?.agentType !== assignment.id) {
      issues.push(`Receipt prompt binding mismatch for ${receipt.node}.`);
    }
    if (!["completed", "blocked", "skipped"].includes(receipt.status)) issues.push(`Invalid receipt status for ${receipt.node}.`);
    if (String(assignment.access || "").startsWith("write") && !equivalentSets([...(receipt.writeScope || [])].sort(), [...(assignment.writeScope || [])].sort())) {
      issues.push(`Receipt writeScope mismatch for ${receipt.node}.`);
    }
    for (const field of ["artifacts", "evidence", "remainingRisks"]) {
      if (!Array.isArray(receipt[field])) issues.push(`Receipt ${receipt.node} must include ${field} as an array.`);
    }
    if (String(assignment.access || "").startsWith("write")) {
      for (const artifact of receipt.artifacts || []) {
        if (!isWorkspaceRelative(artifact)) {
          issues.push(`Writer receipt ${receipt.node} has a non-workspace artifact path: ${artifact}.`);
        } else if (!(assignment.writeScope || []).some((scope) => isWithinScope(artifact, scope))) {
          issues.push(`Writer receipt ${receipt.node} reports an artifact outside its writeScope: ${artifact}.`);
        }
      }
    }
    if (typeof receipt.nextAction !== "string") issues.push(`Receipt ${receipt.node} must include nextAction.`);
  }
  for (const assignment of assignments) {
    const receipt = receiptByNode.get(assignment.node);
    if (!receipt) {
      issues.push(`Missing receipt for ${assignment.node}.`);
      continue;
    }
    if (receipt.status === "completed") {
      for (const dependency of assignment.dependsOn || []) {
        if (receiptByNode.get(dependency)?.status !== "completed") {
          issues.push(`Completed node ${assignment.node} has an incomplete dependency: ${dependency}.`);
        }
      }
    }
  }
  const completedWriters = assignments.filter((assignment) => String(assignment.access || "").startsWith("write") && receiptByNode.get(assignment.node)?.status === "completed");
  for (const gate of plan.gates || []) {
    if (gate.type === "approval" && completedWriters.length) {
      const approved = approvals.filter((approval) => approval.gateId === gate.id && approval.status === "approved");
      const sequencedApprovals = approved.filter((approval) => isEventSequence(approval.sequence));
      if (!approved.length) {
        issues.push(`Missing approved receipt for gate ${gate.id}.`);
      } else if (!sequencedApprovals.length) {
        issues.push(`Approved receipt for gate ${gate.id} must include a positive integer sequence.`);
      }
      for (const writer of completedWriters) {
        const receipt = receiptByNode.get(writer.node);
        if (!isEventSequence(receipt?.sequence)) {
          issues.push(`Completed writer ${writer.node} must include a positive integer sequence for approval-gated execution.`);
        } else if (sequencedApprovals.length && !sequencedApprovals.some((approval) => approval.sequence < receipt.sequence)) {
          issues.push(`Approved gate ${gate.id} must precede completed writer ${writer.node}.`);
        }
      }
    }
    if (gate.type === "completion") {
      for (const slot of gate.requiredSlots || []) {
        const assignment = assignments.find((candidate) => (candidate.slots || []).includes(slot));
        if (!assignment || receiptByNode.get(assignment.node)?.status !== "completed") {
          issues.push(`Completion gate ${gate.id} is unsatisfied for ${slot}.`);
        }
      }
    }
  }
}

console.log(JSON.stringify({ valid: issues.length === 0, issues }, null, 2));
process.exit(issues.length === 0 ? 0 : 1);
