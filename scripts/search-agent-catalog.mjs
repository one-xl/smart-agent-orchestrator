import fs from "node:fs";
import path from "node:path";

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function parseList(value) {
  return [...new Set((value || "").split(",").map((entry) => entry.trim()).filter(Boolean))];
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(text, term) {
  if (/^[a-z0-9+.#/-]+$/i.test(term)) {
    return new RegExp(`(^|[^a-z0-9+.#/-])${escapeRegExp(term)}($|[^a-z0-9+.#/-])`, "i").test(text);
  }
  return text.toLowerCase().includes(term.toLowerCase());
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

const categoryAffinity = {
  frontend: ["engineering", "design"], backend: ["engineering", "data"], testing: ["testing"], security: ["engineering", "specialized", "legal"], devops: ["engineering", "support"], product: ["product", "project"], design: ["design"], data: ["data", "engineering", "support"], documentation: ["engineering", "technical", "specialized"], marketing: ["marketing", "paid"], finance: ["finance", "accounts"], legal: ["legal"], mobile: ["engineering"], ai: ["engineering", "specialized", "agents"], game: ["game", "unity", "unreal", "godot", "roblox"],
};

function extractTags(text) {
  const source = text.toLowerCase();
  return Object.entries(tagVocabulary)
    .filter(([, terms]) => terms.some((term) => hasTerm(source, term)))
    .map(([tag]) => tag);
}

function textTerms(text) {
  return [...new Set((text.toLowerCase().match(/[a-z0-9][a-z0-9+.#/-]{1,}|[\u4e00-\u9fff]{2,}/g) || []))]
    .filter((term) => term.length > 1);
}

function slotAffinity(slot, agent) {
  if (!slot) return 0;
  const groups = agent.groups || [];
  const tags = agent.tags || [];
  const id = agent.id || "";
  if (slot === "risk:security") return groups.includes("security") || tags.includes("security") ? 40 : 0;
  if (slot === "risk:privacy") return id.includes("privacy") ? 40 : 0;
  if (slot === "risk:legal-compliance") return groups.includes("legal") || id.includes("compliance") ? 40 : 0;
  if (slot === "quality:api-validation") return groups.includes("testing") && id.includes("api") ? 40 : 0;
  if (slot === "quality:code-review") return id.includes("code-review") ? 40 : 0;
  if (slot === "governance:orchestration") return id.includes("orchestrator") ? 40 : 0;
  if (slot.startsWith("domain:")) {
    const domain = slot.slice("domain:".length);
    return tags.includes(domain) || id.includes(domain) ? 30 : 0;
  }
  return 0;
}

const catalogArg = readOption("--catalog");
const query = readOption("--query");
const groups = parseList(readOption("--groups"));
const slot = readOption("--slot", "");
const limitValue = readOption("--limit", "12");
const limit = Number(limitValue);
if (!catalogArg || !query) {
  console.error("Usage: node search-agent-catalog.mjs --catalog <catalog.json> --query <task summary> [--groups <group,...>] [--slot <capability slot>] [--limit <positive integer>]");
  process.exit(2);
}
if (!Number.isInteger(limit) || limit <= 0) {
  console.error("--limit must be a positive integer.");
  process.exit(2);
}

const catalog = JSON.parse(fs.readFileSync(path.resolve(catalogArg), "utf8"));
const knownGroups = new Set((catalog.agents || []).flatMap((agent) => agent.groups || []));
const unknownGroups = groups.filter((group) => !knownGroups.has(group));
if (unknownGroups.length) {
  console.error(`Unknown catalog groups: ${unknownGroups.join(", ")}`);
  process.exit(1);
}
const queryTags = extractTags(query);
const queryTerms = textTerms(query);
const slotTerms = textTerms(slot.replace(/[:_]/g, " "));
const groupedAgents = (catalog.agents || []).filter((agent) => !groups.length || (agent.groups || []).some((group) => groups.includes(group)));
const ranked = groupedAgents
  .map((agent) => {
    const haystack = `${agent.id} ${agent.name} ${agent.description} ${(agent.tags || []).join(" ")}`.toLowerCase();
    const matchedTags = (agent.tags || []).filter((tag) => queryTags.includes(tag));
    const matchedSignals = matchedTags.flatMap((tag) => tagVocabulary[tag]
      .filter((term) => query.toLowerCase().includes(term) && hasTerm(haystack, term)));
    const matchedTerms = [...new Set([
      ...matchedSignals,
      ...queryTerms.filter((term) => term.length >= 3 && haystack.includes(term)),
      ...slotTerms.filter((term) => haystack.includes(term)),
    ])];
    const signalScore = matchedSignals.reduce((total, term) => total + (term.length >= 3 ? 16 : 8), 0);
    const affinityScore = matchedTags.reduce((total, tag) => total + (categoryAffinity[tag]?.includes(agent.category) ? 8 : 0), 0);
    const slotScore = slotTerms.reduce((total, term) => total + (haystack.includes(term) ? 7 : 0), 0) + slotAffinity(slot, agent);
    let score = matchedTags.length * 4 + signalScore + matchedTerms.length * 2 + affinityScore + slotScore;
    if (query.toLowerCase().includes(agent.id.toLowerCase())) score += 30;
    if (query.toLowerCase().includes(agent.name.toLowerCase())) score += 20;
    return { ...agent, score, matchedTags, matchedTerms };
  })
  .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));

const positive = ranked.filter((agent) => agent.score > 0);
const candidates = (positive.length ? positive : ranked).slice(0, limit)
  .map(({ id, name, description, category, tags, groups: sourceGroups, score, matchedTags, matchedTerms }) => ({
    id, name, description, category, tags, sourceGroups, score, matchedTags, matchedTerms,
  }));

console.log(JSON.stringify({ query, groups, slot: slot || null, queryTags, candidates }, null, 2));
