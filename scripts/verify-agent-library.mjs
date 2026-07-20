import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const bundledAgentDir = path.resolve(scriptDir, "..", "assets", "codex-agents");

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function decodeTomlString(value) {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value;
  }
}

function readTomlField(text, name) {
  const line = text.split(/\r?\n/)
    .map((entry) => entry.replace(/^\uFEFF/, ""))
    .find((entry) => entry.startsWith(`${name} = `));
  if (!line) return "";
  const value = line.slice(line.indexOf("=") + 1).trim();
  if (!value.startsWith('"') || !value.endsWith('"')) return "";
  return decodeTomlString(value.slice(1, -1));
}

function readTomlMultilineField(text, name) {
  const prefix = `${name} = \"\"\"`;
  const start = text.indexOf(prefix);
  if (start < 0) return "";
  const contentStart = start + prefix.length;
  const end = text.lastIndexOf('\"\"\"');
  return end > contentStart ? text.slice(contentStart, end) : "";
}

const agentDir = path.resolve(readOption("--agent-dir", bundledAgentDir));
const result = {
  agentDir,
  ready: false,
  agentCount: 0,
  invalidFiles: [],
  duplicateIds: [],
};

if (!fs.existsSync(agentDir)) {
  result.error = "Missing bundled Codex agents.";
  console.log(JSON.stringify(result, null, 2));
  process.exit(1);
}

const ids = new Set();
for (const file of fs.readdirSync(agentDir).filter((entry) => entry.endsWith(".toml")).sort()) {
  const fullPath = path.join(agentDir, file);
  const text = fs.readFileSync(fullPath, "utf8");
  const id = readTomlField(text, "name");
  const description = readTomlField(text, "description");
  const instructions = readTomlMultilineField(text, "developer_instructions");

  if (!id || !description || !instructions.trim()) {
    result.invalidFiles.push(file);
    continue;
  }
  if (ids.has(id)) {
    result.duplicateIds.push(id);
    continue;
  }
  ids.add(id);
}

result.agentCount = ids.size;
result.ready = result.agentCount > 0 && result.invalidFiles.length === 0 && result.duplicateIds.length === 0;
console.log(JSON.stringify(result, null, 2));
process.exit(result.ready ? 0 : 1);
