import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const defaultAgentDir = path.join(skillRoot, "assets", "codex-agents");
const defaultOutput = path.join(skillRoot, "references", "agent-groups.json");

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function walk(directory) {
  const results = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if ([".git", "assets", "integrations", "scripts", "examples", "strategy"].includes(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) results.push(...walk(fullPath));
    if (entry.isFile() && entry.name.endsWith(".md")) results.push(fullPath);
  }
  return results;
}

function hash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

const source = readOption("--source");
const agentDir = path.resolve(readOption("--agent-dir", defaultAgentDir));
const output = path.resolve(readOption("--output", defaultOutput));
if (!source) {
  console.error("Usage: node build-agent-groups.mjs --source <agency-agents-zh-root> [--agent-dir <directory>] [--output <agent-groups.json>]");
  process.exit(2);
}

const sourceRoot = path.resolve(source);
const availableIds = new Set(fs.readdirSync(agentDir)
  .filter((file) => file.endsWith(".toml"))
  .map((file) => path.basename(file, ".toml")));
const byAgent = {};
for (const markdown of walk(sourceRoot)) {
  const id = path.basename(markdown, ".md");
  if (!availableIds.has(id)) continue;
  const sourcePath = path.relative(sourceRoot, markdown).split(path.sep).join(path.posix.sep);
  const parts = sourcePath.split("/");
  const primaryGroup = parts[0];
  const detailedGroup = parts.slice(0, -1).join("/");
  const tomlPath = path.join(agentDir, `${id}.toml`);
  byAgent[id] = {
    sourcePath,
    groups: [...new Set([primaryGroup, detailedGroup].filter(Boolean))],
    sourceSha256: hash(markdown),
    promptSha256: hash(tomlPath),
  };
}

const missing = [...availableIds].filter((id) => !byAgent[id]).sort();
const groups = {};
for (const [id, entry] of Object.entries(byAgent)) {
  for (const group of entry.groups) {
    groups[group] ||= [];
    groups[group].push(id);
  }
}
for (const ids of Object.values(groups)) ids.sort();

const manifest = {
  schemaVersion: 1,
  source: "agency-agents-zh",
  generatedAt: new Date().toISOString(),
  agentCount: availableIds.size,
  mappedAgentCount: Object.keys(byAgent).length,
  missing,
  groups,
  byAgent,
};
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ output, agentCount: manifest.agentCount, mappedAgentCount: manifest.mappedAgentCount, groupCount: Object.keys(groups).length, missing }, null, 2));
process.exit(missing.length ? 1 : 0);
