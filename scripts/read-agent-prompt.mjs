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

function readTomlField(text, name) {
  const line = text.split(/\r?\n/)
    .map((entry) => entry.replace(/^\uFEFF/, ""))
    .find((entry) => entry.startsWith(`${name} = `));
  if (!line) return "";
  const value = line.slice(line.indexOf("=") + 1).trim();
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : "";
}

function readInstructions(text) {
  const prefix = 'developer_instructions = """';
  const start = text.indexOf(prefix);
  if (start < 0) return "";
  const contentStart = start + prefix.length;
  const end = text.lastIndexOf('"""');
  return end > contentStart ? text.slice(contentStart, end).trim() : "";
}

const id = readOption("--id");
const source = path.resolve(readOption("--source", bundledAgentDir));
const format = readOption("--format", "json");
if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
  console.error("Usage: node read-agent-prompt.mjs --id <agent-id> [--source <directory>] [--format json|text]");
  process.exit(2);
}

const file = path.join(source, `${id}.toml`);
if (!fs.existsSync(file)) {
  console.error(`Bundled agent does not exist: ${id}`);
  process.exit(1);
}
const text = fs.readFileSync(file, "utf8");
const payload = {
  id: readTomlField(text, "name"),
  description: readTomlField(text, "description"),
  developerInstructions: readInstructions(text),
  sourceFile: file,
  sha256: crypto.createHash("sha256").update(text).digest("hex"),
};
if (payload.id !== id || !payload.description || !payload.developerInstructions) {
  console.error(`Invalid bundled agent TOML: ${id}`);
  process.exit(1);
}

if (format === "text") {
  console.log(payload.developerInstructions);
} else {
  console.log(JSON.stringify(payload, null, 2));
}
