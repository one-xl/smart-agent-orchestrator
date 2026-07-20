import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const defaultAgentDir = path.join(skillRoot, "assets", "codex-agents");
const defaultGroups = path.join(skillRoot, "references", "agent-groups.json");
const defaultCatalog = path.join(skillRoot, "references", "agent-catalog.json");

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function hash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function equivalentSets(left, right) {
  const normalizedLeft = [...new Set(left)];
  const normalizedRight = [...new Set(right)];
  return normalizedLeft.length === normalizedRight.length && normalizedLeft.every((item) => normalizedRight.includes(item));
}

function sourceGroupsForPath(sourcePath) {
  const normalized = String(sourcePath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized)
    || /^[A-Za-z]:/.test(normalized) || normalized.split("/").some((part) => !part || part === "." || part === "..")) {
    return null;
  }
  const parts = normalized.split("/");
  const primaryGroup = parts[0];
  const detailedGroup = parts.slice(0, -1).join("/");
  return [...new Set([primaryGroup, detailedGroup].filter(Boolean))];
}

function indexedGroupsForAgent(groups, id) {
  return Object.entries(groups.groups || {})
    .filter(([, ids]) => Array.isArray(ids) && ids.includes(id))
    .map(([group]) => group);
}

function readFrontMatter(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  return Object.fromEntries(match[1].split(/\r?\n/)
    .map((line) => line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.trim()]));
}

function walkSourceRoleFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if ([".git", ".github", "assets", "integrations", "scripts", "examples", "strategy"].includes(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkSourceRoleFiles(fullPath));
    if (entry.isFile() && entry.name.endsWith(".md")) {
      const frontMatter = readFrontMatter(fullPath);
      if (["name", "description", "color", "emoji"].every((field) => frontMatter[field])) files.push(fullPath);
    }
  }
  return files;
}

const sourceArg = readOption("--source");
if (!sourceArg) {
  console.error("Usage: node verify-source-provenance.mjs --source <agency-agents-zh-root> [--agent-dir <codex-agent-dir>] [--groups <agent-groups.json>] [--catalog <agent-catalog.json>]");
  process.exit(2);
}

const sourceRoot = path.resolve(sourceArg);
const agentDir = path.resolve(readOption("--agent-dir", defaultAgentDir));
const groups = JSON.parse(fs.readFileSync(path.resolve(readOption("--groups", defaultGroups)), "utf8"));
const catalog = JSON.parse(fs.readFileSync(path.resolve(readOption("--catalog", defaultCatalog)), "utf8"));
const issues = [];
const byAgent = groups.byAgent || {};
const assetIds = fs.existsSync(agentDir)
  ? fs.readdirSync(agentDir).filter((file) => file.endsWith(".toml")).map((file) => path.basename(file, ".toml")).sort()
  : [];
const sourceRoleFiles = walkSourceRoleFiles(sourceRoot);
const sourceRoleIds = sourceRoleFiles.map((file) => path.basename(file, ".md")).sort();
const sourceIntegrationDir = path.join(sourceRoot, "integrations", "codex", "agents");
const sourceIntegrationIds = fs.existsSync(sourceIntegrationDir)
  ? fs.readdirSync(sourceIntegrationDir).filter((file) => file.endsWith(".toml")).map((file) => path.basename(file, ".toml")).sort()
  : [];

if (groups.source !== "agency-agents-zh") issues.push("agent-groups manifest does not identify agency-agents-zh as its source.");
if (groups.agentCount !== assetIds.length) issues.push(`agentCount mismatch: manifest=${groups.agentCount}, assets=${assetIds.length}.`);
if (groups.mappedAgentCount !== Object.keys(byAgent).length) issues.push("mappedAgentCount does not match byAgent.");
if ((groups.missing || []).length) issues.push(`Manifest contains missing agents: ${groups.missing.join(", ")}.`);
if (new Set(assetIds).size !== assetIds.length) issues.push("Bundled Codex agent IDs are not unique.");
if (new Set(sourceRoleIds).size !== sourceRoleIds.length) issues.push("Original Markdown role IDs are not unique.");
if (!equivalentSets(sourceRoleIds, assetIds)) issues.push("Original Markdown role IDs do not exactly match bundled Codex agent IDs.");
if (!equivalentSets(sourceRoleIds, Object.keys(byAgent).sort())) issues.push("Original Markdown role IDs do not exactly match the provenance manifest.");
if (!equivalentSets(sourceRoleIds, sourceIntegrationIds)) issues.push("Original Markdown role IDs do not exactly match original Codex integration IDs.");

for (const id of assetIds) {
  const entry = byAgent[id];
  if (!entry) {
    issues.push(`Bundled agent has no provenance entry: ${id}.`);
    continue;
  }
  const expectedGroups = sourceGroupsForPath(entry.sourcePath);
  if (!expectedGroups) {
    issues.push(`Provenance entry has an invalid sourcePath for ${id}: ${entry.sourcePath || "<missing>"}.`);
  } else {
    if (!equivalentSets(entry.groups || [], expectedGroups)) {
      issues.push(`Provenance groups do not match sourcePath for ${id}.`);
    }
    if (!equivalentSets(indexedGroupsForAgent(groups, id), expectedGroups)) {
      issues.push(`Group index does not match sourcePath for ${id}.`);
    }
  }
  const markdown = path.join(sourceRoot, entry.sourcePath || "");
  const bundledToml = path.join(agentDir, `${id}.toml`);
  const sourceToml = path.join(sourceRoot, "integrations", "codex", "agents", `${id}.toml`);
  if (!fs.existsSync(markdown)) {
    issues.push(`Missing original Markdown source for ${id}: ${entry.sourcePath}.`);
  } else {
    if (hash(markdown) !== entry.sourceSha256) issues.push(`Original Markdown hash drifted for ${id}.`);
    const frontMatter = readFrontMatter(markdown);
    for (const field of ["name", "description", "color", "emoji"]) {
      if (!frontMatter[field]) issues.push(`Original Markdown ${entry.sourcePath} lacks front-matter field '${field}'.`);
    }
  }
  if (!fs.existsSync(bundledToml) || hash(bundledToml) !== entry.promptSha256) issues.push(`Bundled Codex prompt hash drifted for ${id}.`);
  if (!fs.existsSync(sourceToml)) {
    issues.push(`Missing original Codex integration for ${id}.`);
  } else if (fs.existsSync(bundledToml) && !fs.readFileSync(sourceToml).equals(fs.readFileSync(bundledToml))) {
    issues.push(`Bundled Codex prompt differs from original integration for ${id}.`);
  }
}

for (const id of Object.keys(byAgent)) {
  if (!assetIds.includes(id)) issues.push(`Provenance entry has no bundled Codex agent: ${id}.`);
}
const catalogIds = new Set((catalog.agents || []).map((agent) => agent.id));
if (catalogIds.size !== assetIds.length) issues.push(`Catalog agent count mismatch: catalog=${catalogIds.size}, assets=${assetIds.length}.`);
for (const id of assetIds) {
  const agent = (catalog.agents || []).find((candidate) => candidate.id === id);
  if (!agent) {
    issues.push(`Catalog is missing ${id}.`);
  } else if (agent.promptSha256 !== byAgent[id]?.promptSha256) {
    issues.push(`Catalog prompt hash drifted for ${id}.`);
  } else {
    const expectedGroups = sourceGroupsForPath(byAgent[id]?.sourcePath);
    if (expectedGroups && !equivalentSets(agent.groups || [], expectedGroups)) {
      issues.push(`Catalog groups do not match sourcePath for ${id}.`);
    }
  }
}

console.log(JSON.stringify({
  ready: issues.length === 0,
  sourceRoot,
  agentDir,
  sourceAgentCount: Object.keys(byAgent).length,
  sourceMarkdownAgentCount: sourceRoleIds.length,
  sourceIntegrationAgentCount: sourceIntegrationIds.length,
  bundledAgentCount: assetIds.length,
  catalogAgentCount: catalogIds.size,
  issues,
}, null, 2));
process.exit(issues.length === 0 ? 0 : 1);
