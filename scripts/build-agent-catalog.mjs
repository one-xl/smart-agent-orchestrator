import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const bundledAgentDir = path.resolve(scriptDir, "..", "assets", "codex-agents");
const defaultGroups = path.resolve(scriptDir, "..", "references", "agent-groups.json");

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

const tagVocabulary = {
  frontend: ["frontend", "front-end", "前端", "react", "vue", "angular", "svelte", "css", "html", "web", "用户界面", "界面", "组件", "网页", "无障碍", "accessibility"],
  backend: ["backend", "back-end", "后端", "api", "server", "服务端", "database", "数据库", "微服务", "microservice"],
  testing: ["test", "testing", "qa", "quality", "测试", "端到端", "质量", "性能", "e2e", "playwright", "benchmark", "performance"],
  security: ["security", "secure", "安全", "threat", "owasp", "漏洞", "鉴权", "认证", "authentication", "authorization", "compliance", "合规"],
  devops: ["devops", "sre", "deploy", "deployment", "ci/cd", "infra", "基础设施", "部署", "运维", "incident", "故障", "回滚", "rollback", "生产", "production"],
  product: ["product", "产品", "prd", "roadmap", "用户研究", "requirement", "需求"],
  design: ["design", "设计", "视觉", "brand", "品牌", "figma", "交互"],
  data: ["data", "数据", "etl", "analytics", "分析", "warehouse", "机器学习", "machine learning"],
  documentation: ["documentation", "document", "文档", "technical writer", "写作", "api 文档"],
  marketing: ["marketing", "growth", "营销", "增长", "小红书", "抖音", "内容", "seo"],
  finance: ["finance", "financial", "财务", "预算", "发票", "会计"],
  legal: ["legal", "law", "法律", "合同", "隐私", "法务"],
  mobile: ["mobile", "ios", "android", "移动", "小程序", "flutter", "react native"],
  ai: ["llm", "大模型", "模型", "机器学习", "machine learning", "prompt", "智能体", "agentic"],
  game: ["game", "unity", "unreal", "godot", "游戏", "roblox"],
};

function inferTags(text) {
  const source = text.toLowerCase();
  return Object.entries(tagVocabulary)
    .filter(([, terms]) => terms.some((term) => source.includes(term)))
    .map(([tag]) => tag);
}

const outputArg = readOption("--output");
if (!outputArg) {
  console.error("Usage: node build-agent-catalog.mjs --output <catalog.json> [--agent-dir <directory>]");
  process.exit(2);
}

const agentDir = path.resolve(readOption("--agent-dir", bundledAgentDir));
const groupsPath = path.resolve(readOption("--groups", defaultGroups));
if (!fs.existsSync(agentDir)) {
  console.error(`Missing bundled Codex agents: ${agentDir}`);
  process.exit(1);
}

const groupManifest = fs.existsSync(groupsPath) ? JSON.parse(fs.readFileSync(groupsPath, "utf8")) : { byAgent: {} };
const agents = fs.readdirSync(agentDir)
  .filter((entry) => entry.endsWith(".toml"))
  .sort()
  .map((file) => {
    const text = fs.readFileSync(path.join(agentDir, file), "utf8");
    const id = readTomlField(text, "name");
    const description = readTomlField(text, "description");
    const category = id.split("-")[0] || "general";
    return {
      id,
      name: path.basename(file, ".toml"),
      description,
      category,
      tags: inferTags(`${id} ${description}`),
      groups: groupManifest.byAgent?.[id]?.groups || [],
      sourcePath: groupManifest.byAgent?.[id]?.sourcePath || null,
      promptSha256: groupManifest.byAgent?.[id]?.promptSha256 || null,
      runtimeFile: path.posix.join("integrations", "codex", "agents", file),
    };
  })
  .filter((agent) => agent.id && agent.description);

const catalog = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: {
    type: "bundled-skill-assets",
    agentDirectory: path.relative(path.resolve(scriptDir, ".."), agentDir).split(path.sep).join(path.posix.sep),
  },
  summary: {
    agentCount: agents.length,
    categories: Object.fromEntries(
      [...new Set(agents.map((agent) => agent.category))]
        .sort()
        .map((category) => [category, agents.filter((agent) => agent.category === category).length]),
    ),
  },
  agents,
};

const output = path.resolve(outputArg);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ output, agentCount: agents.length, categories: catalog.summary.categories }, null, 2));
