import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const bundledAgentDir = path.resolve(scriptDir, "..", "assets", "codex-agents");

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function parseIds(value) {
  return [...new Set((value || "").split(",").map((id) => id.trim()).filter(Boolean))];
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function isAgentId(value) {
  return /^[a-z0-9][a-z0-9-]*$/.test(value);
}

function readTomlField(text, name) {
  const line = text.split(/\r?\n/)
    .map((entry) => entry.replace(/^\uFEFF/, ""))
    .find((entry) => entry.startsWith(`${name} = `));
  if (!line) return "";
  const value = line.slice(line.indexOf("=") + 1).trim();
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : "";
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

const project = path.resolve(readOption("--project", process.cwd()));
const sourceDir = path.resolve(readOption("--source", bundledAgentDir));
const planArg = readOption("--plan");
const plan = planArg ? JSON.parse(fs.readFileSync(path.resolve(planArg), "utf8")) : null;
const planIds = plan ? [...new Set(plan.selectedAgentIds || [])] : [];
const explicitIds = parseIds(readOption("--ids"));
const ids = unique([...explicitIds, ...planIds]);
const replace = process.argv.includes("--replace");
const targetDir = path.join(project, ".codex", "agents");
const unresolvedPlanWriters = plan
  ? (plan.phases || []).flatMap((phase) => phase.agents || [])
    .filter((agent) => String(agent.access || "").startsWith("write") && (!(agent.writeScope || []).length || (agent.blockedBy || []).length))
  : [];

if (plan && explicitIds.length) {
  console.log(JSON.stringify({ installed: [], alreadyPresent: [], missing: [], conflicts: [], targetDir, error: "Use either --ids or --plan, not both." }, null, 2));
  process.exit(1);
}

if (plan?.uncoveredCapabilities?.length) {
  console.log(JSON.stringify({ installed: [], alreadyPresent: [], missing: [], conflicts: [], targetDir, error: "Cannot install a plan with uncovered capabilities." }, null, 2));
  process.exit(1);
}
if (plan && (plan.executionReadiness?.ready !== true || unresolvedPlanWriters.length)) {
  console.log(JSON.stringify({ installed: [], alreadyPresent: [], missing: [], conflicts: [], targetDir, error: "Cannot install a plan that is not execution-ready." }, null, 2));
  process.exit(1);
}
if (plan && (!plan.promptBindings || planIds.some((id) => plan.promptBindings[id]?.agentType !== id || !/^[a-f0-9]{64}$/i.test(plan.promptBindings[id]?.sha256 || "")))) {
  console.log(JSON.stringify({ installed: [], alreadyPresent: [], missing: [], conflicts: [], targetDir, error: "Cannot install a plan without complete exact prompt bindings." }, null, 2));
  process.exit(1);
}

if (!ids.length || ids.some((id) => !isAgentId(id))) {
  console.error("Usage: node ensure-project-agents.mjs --project <project-root> (--ids <comma-separated-agent-ids> | --plan <workflow-plan.json>) [--source <directory>] [--replace]");
  process.exit(2);
}

const pending = [];
const conflicts = [];
const missing = [];

for (const id of ids) {
  const source = path.join(sourceDir, `${id}.toml`);
  if (!fs.existsSync(source)) {
    missing.push(id);
    continue;
  }
  const sourceBytes = fs.readFileSync(source);
  const sourceText = sourceBytes.toString("utf8");
  if (readTomlField(sourceText, "name") !== id || !readTomlField(sourceText, "description") || !sourceText.includes('developer_instructions = """')) {
    missing.push(id);
    continue;
  }
  if (plan && plan.promptBindings[id].sha256 !== hash(sourceBytes)) {
    missing.push(id);
    continue;
  }
  const target = path.join(targetDir, `${id}.toml`);
  if (fs.existsSync(target) && !replace && !fs.readFileSync(target).equals(sourceBytes)) {
    conflicts.push(id);
    continue;
  }
  pending.push({ id, sourceBytes, target, exists: fs.existsSync(target) });
}

if (missing.length || conflicts.length) {
  console.log(JSON.stringify({ installed: [], alreadyPresent: [], missing, conflicts, targetDir }, null, 2));
  process.exit(1);
}

fs.mkdirSync(targetDir, { recursive: true });
const installed = [];
const alreadyPresent = [];
for (const item of pending) {
  if (item.exists && !replace) {
    alreadyPresent.push(item.id);
    continue;
  }
  fs.writeFileSync(item.target, item.sourceBytes);
  installed.push(item.id);
}

console.log(JSON.stringify({ installed, alreadyPresent, missing: [], conflicts: [], targetDir }, null, 2));
