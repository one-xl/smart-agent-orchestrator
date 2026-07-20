import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function walk(directory, extension) {
  const files = [];
  if (!fs.existsSync(directory)) return files;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(fullPath, extension));
    if (entry.isFile() && (!extension || entry.name.endsWith(extension))) files.push(fullPath);
  }
  return files;
}

function sameFile(left, right) {
  return fs.existsSync(right) && fs.readFileSync(left).equals(fs.readFileSync(right));
}

function compareTree(source, target, extension) {
  const sourceFiles = walk(source, extension);
  const sourceRelative = new Set(sourceFiles.map((file) => path.relative(source, file)));
  const targetFiles = walk(target, extension);
  return {
    missing: sourceFiles.filter((file) => !fs.existsSync(path.join(target, path.relative(source, file)))).map((file) => path.relative(source, file)),
    changed: sourceFiles.filter((file) => fs.existsSync(path.join(target, path.relative(source, file))) && !sameFile(file, path.join(target, path.relative(source, file)))).map((file) => path.relative(source, file)),
    extra: targetFiles.map((file) => path.relative(target, file)).filter((file) => !sourceRelative.has(file)),
    sourceFiles,
  };
}

function copyChanged(source, target, comparison, prune) {
  for (const relative of [...comparison.missing, ...comparison.changed]) {
    const from = path.join(source, relative);
    const to = path.join(target, relative);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  if (prune) {
    for (const relative of comparison.extra) fs.rmSync(path.join(target, relative), { force: true });
  }
}

const sourceArg = readOption("--source");
const apply = process.argv.includes("--apply");
const prune = process.argv.includes("--prune");
if (!sourceArg) {
  console.error("Usage: node sync-agency-library.mjs --source <agency-agents-zh-root> [--apply --prune]");
  process.exit(2);
}

const sourceRoot = path.resolve(sourceArg);
const targets = [
  { name: "codexAgents", source: path.join(sourceRoot, "integrations", "codex", "agents"), target: path.join(skillRoot, "assets", "codex-agents"), extension: ".toml" },
  { name: "strategy", source: path.join(sourceRoot, "strategy"), target: path.join(skillRoot, "references", "agency-strategy"), extension: ".md" },
  { name: "examples", source: path.join(sourceRoot, "examples"), target: path.join(skillRoot, "references", "agency-examples"), extension: ".md" },
];
const report = {};
const failures = [];
const comparisons = [];
for (const target of targets) {
  if (!fs.existsSync(target.source)) {
    failures.push(`Missing source directory: ${target.source}`);
    continue;
  }
  const comparison = compareTree(target.source, target.target, target.extension);
  comparisons.push({ target, comparison });
  report[target.name] = { missing: comparison.missing, changed: comparison.changed, extra: comparison.extra };
  if (apply && comparison.extra.length && !prune) {
    failures.push(`Refusing to leave stale ${target.name} assets; rerun with --apply --prune.`);
  }
}

if (apply && !failures.length) {
  for (const { target, comparison } of comparisons) copyChanged(target.source, target.target, comparison, prune);
  const groupsResult = spawnSync(process.execPath, [path.join(scriptDir, "build-agent-groups.mjs"), "--source", sourceRoot], { encoding: "utf8" });
  if (groupsResult.status !== 0) {
    failures.push(groupsResult.stderr.trim() || "build-agent-groups failed");
  } else {
    const catalogResult = spawnSync(process.execPath, [path.join(scriptDir, "build-agent-catalog.mjs"), "--output", path.join(skillRoot, "references", "agent-catalog.json")], { encoding: "utf8" });
    if (catalogResult.status !== 0) failures.push(catalogResult.stderr.trim() || "build-agent-catalog failed");
  }
}

console.log(JSON.stringify({ sourceRoot, applied: apply, pruned: apply && prune, report, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
