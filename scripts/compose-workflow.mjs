import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const defaultCatalog = path.join(skillRoot, "references", "agent-catalog.json");
const defaultCapabilities = path.join(skillRoot, "references", "agent-capabilities.json");
const defaultGroupsManifest = path.join(skillRoot, "references", "agent-groups.json");

const codeDomains = new Set(["frontend", "backend", "data", "mobile", "ai", "game", "iot", "gis", "security", "testing", "devops"]);
const implementationClasses = new Set(["implementation", "deployment", "incident"]);
const phaseOrder = ["plan", "discover", "implement", "review", "validate"];

const domainTerms = {
  frontend: ["frontend", "front-end", "前端", "react", "vue", "angular", "svelte", "css", "html", "网页", "页面", "组件", "界面"],
  backend: ["backend", "back-end", "后端", "api", "rest", "graphql", "server", "服务端", "接口", "微服务", "node.js"],
  data: ["数据", "data", "etl", "数据管道", "warehouse", "schema", "sql", "数据库", "数据仓库", "数据迁移"],
  testing: ["testing", "tests", "test", "unit test", "unit tests", "integration test", "integration tests", "qa", "单元测试", "集成测试", "端到端", "e2e", "playwright", "pytest", "回归测试", "测试"],
  devops: ["devops", "sre", "ci/cd", "部署", "发布", "上线", "回滚", "基础设施", "运维", "infra"],
  design: ["design", "figma", "视觉", "交互", "ux", "ui", "品牌", "设计稿"],
  product: ["product", "prd", "roadmap", "用户故事", "用户研究", "产品需求", "需求文档"],
  marketing: ["marketing", "营销", "增长", "seo", "小红书", "抖音", "投放", "内容运营"],
  finance: ["finance", "financial", "财务", "发票", "预算", "会计", "税务"],
  legal: ["legal", "法律", "合同", "法务", "合规", "法规"],
  documentation: ["documentation", "document", "readme", "说明书", "教程", "技术文档", "文档"],
  mobile: ["mobile", "ios", "android", "移动端", "小程序", "flutter", "react native"],
  ai: ["llm", "大模型", "模型", "智能体", "agent", "prompt", "机器学习", "mcp"],
  game: ["game", "游戏", "unity", "unreal", "godot", "roblox"],
  sales: ["sales", "销售", "商机", "客户开发", "报价"],
  support: ["support", "客服", "工单", "客户支持"],
  supply: ["supply", "供应链", "库存", "采购", "物流"],
  hr: ["hr", "招聘", "入职", "绩效", "人力"],
  academic: ["academic", "学术", "论文", "课题"],
  operations: ["operations", "运营流程", "业务流程", "流程优化", "效率提升"],
  translation: ["translation", "翻译", "中英", "英文", "中文"],
  government: ["政府", "政务", "tog", "招投标"],
  healthcare: ["医疗", "健康", "患者", "药品", "医美"],
  spatial: ["xr", "vr", "visionos", "空间计算", "增强现实", "虚拟现实"],
  iot: ["iot", "物联网", "mqtt", "嵌入式", "设备接入"],
  gis: ["gis", "地理信息", "地图", "空间数据", "遥感", "测绘", "bim"],
  security: ["appsec", "渗透", "penetration", "secops", "安全架构", "owasp"],
  "project-management": ["项目管理", "里程碑", "项目计划", "项目排期"],
};

const riskTerms = {
  security: ["安全", "漏洞", "鉴权", "认证", "authorization", "authentication", "密码", "密钥", "token", "支付", "payment"],
  privacy: ["隐私", "个人信息", "personal data", "pii", "敏感数据", "数据保留"],
  production: ["生产", "production", "线上", "发布", "deploy", "deployment", "上线", "回滚"],
  legal: ["合规", "法律", "合同", "监管", "法规"],
  destructive: ["删除", "清空", "drop", "delete", "deletion", "purge", "erase", "destroy", "truncate", "wipe", "permanently", "永久删除", "迁移", "migration", "破坏性", "不可逆"],
  external: ["发送", "付款", "下单", "外部系统", "external system", "third party", "third-party", "webhook", "send", "notify", "notification", "email", "第三方写入", "通知用户"],
};

const actionTerms = ["实现", "开发", "修复", "新增", "增加", "重构", "迁移", "集成", "创建", "修改", "删除", "发送", "通知", "部署", "发布", "build", "implement", "fix", "add", "refactor", "migrate", "integrate", "create", "update", "delete", "remove", "purge", "erase", "destroy", "send", "notify", "deploy", "release"];
const uncertaintyTerms = ["方案", "选型", "不确定", "探索", "从零", "未知", "多个方案", "架构", "设计"];
const couplingTerms = ["集成", "integration", "端到端", "协同", "联动", "工作流", "workflow", "跨域"];
const validationTerms = ["测试", "test", "tests", "testing", "coverage", "验收", "回归", "性能", "api", "接口", "发布"];
const hardReadOnlyTerms = ["只读", "不要修改", "不改代码", "不做修改"];
const readOnlyTerms = ["分析", "审查", "review", "audit", "总结", "summarize", "解释", "explain"];

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function parseList(value) {
  return [...new Set((value || "").split(",").map((item) => item.trim()).filter(Boolean))];
}

function clamp(value) {
  return Math.max(0, Math.min(2, value));
}

function scoreValue(value, fallback, name) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 0 || value > 2) throw new Error(`${name} must be an integer from 0 to 2.`);
  return value;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(text, term) {
  const normalized = term.toLowerCase();
  if (/^[a-z0-9+.#/-]+$/i.test(normalized)) {
    return new RegExp(`(^|[^a-z0-9+.#/-])${escapeRegExp(normalized)}($|[^a-z0-9+.#/-])`, "i").test(text);
  }
  return text.includes(normalized);
}

function matchedTerms(text, terms) {
  return terms.filter((term) => hasTerm(text, term));
}

function hasAny(text, terms) {
  return matchedTerms(text, terms).length > 0;
}

function isTestingFocusedTask(text) {
  const testingOnly = [
    /(?:补充|添加|增加|新增|编写|修复).{0,8}(?:单元|集成|端到端|e2e)?测试/,
    /\b(?:add|write|fix|repair)\s+(?:a\s+)?(?:unit\s+|integration\s+|e2e\s+)?tests?\b/i,
    /\b(?:test coverage|coverage)\b/i,
  ].some((pattern) => pattern.test(text));
  const broaderDelivery = [
    /\b(?:implement|build|develop|create|refactor|migrate|integrate|new feature)\b/i,
    /实现|开发|重构|迁移|集成|新功能/,
  ].some((pattern) => pattern.test(text));
  return testingOnly && !broaderDelivery;
}

function loadJson(file) {
  return JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
}

function inferDomainSignals(text) {
  return Object.fromEntries(Object.entries(domainTerms)
    .map(([domain, terms]) => [domain, matchedTerms(text, terms)])
    .filter(([, matches]) => matches.length));
}

function inferRisks(text) {
  return Object.entries(riskTerms)
    .filter(([, terms]) => hasAny(text, terms))
    .map(([risk]) => risk);
}

function inferClass(text, domains) {
  const changeRequest = hasAny(text, actionTerms);
  if (hasAny(text, ["事故", "incident", "故障", "outage", "p0", "p1"])) return "incident";
  if (hasAny(text, ["部署", "发布", "deploy", "release", "上线", "回滚"])) return "deployment";
  if (!changeRequest && hasAny(text, ["审查", "review", "audit", "检查", "评估"])) return "review";
  if (!changeRequest && hasAny(text, ["调研", "研究", "investigate", "排查", "分析原因", "梳理", "盘点", "诊断", "分析"])) return "investigation";
  if (domains.includes("marketing") || domains.includes("documentation") || hasAny(text, ["写一篇", "文案", "内容", "翻译", "总结", "summarize"])) return "content";
  if ((domains.includes("design") || domains.includes("product")) && !hasAny(text, actionTerms)) return "design";
  return "implementation";
}

function inferWrite(taskClass, text) {
  if (hasAny(text, hardReadOnlyTerms)) return false;
  if (hasAny(text, readOnlyTerms) && !hasAny(text, actionTerms)) return false;
  if (["review", "investigation"].includes(taskClass) && !hasAny(text, actionTerms)) return false;
  return implementationClasses.has(taskClass) || hasAny(text, actionTerms);
}

function levelNumber(level) {
  return Number.parseInt(String(level || "L0").slice(1), 10) || 0;
}

function levelName(number) {
  return `L${Math.max(0, Math.min(4, number))}`;
}

function minimumRiskLevel(profile) {
  if (profile.write && profile.risks.some((risk) => ["production", "destructive", "external"].includes(risk))) return 4;
  if (profile.risks.includes("security")) return 3;
  if (profile.risks.includes("production") || profile.risks.includes("destructive") || profile.risks.includes("external")) return 3;
  if (profile.risks.includes("privacy") || profile.risks.includes("legal")) return 2;
  return 0;
}

function inferLevel(score, profile) {
  let level = score <= 1 ? 0 : score <= 3 ? 1 : score <= 6 ? 2 : score <= 8 ? 3 : 4;
  level = Math.max(level, minimumRiskLevel(profile));
  if (profile.write && profile.domains.some((domain) => codeDomains.has(domain))) level = Math.max(level, 1);
  if (profile.explicitMultiAgent) {
    level = Math.max(level, profile.domains.length >= 2 || profile.write ? 2 : 1);
  }
  return level;
}

function normalizeWriteScopes(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result = {};
  for (const [key, entries] of Object.entries(value)) {
    if (!Array.isArray(entries)) throw new Error(`writeScopes.${key} must be an array.`);
    const normalized = unique(entries.map((entry) => String(entry).replace(/\\/g, "/").replace(/^\.\//, "").trim()));
    for (const entry of normalized) {
      if (!entry || entry === "." || path.posix.isAbsolute(entry) || path.win32.isAbsolute(entry) || /^[A-Za-z]:/.test(entry)
        || /[*?{}[\]]/.test(entry) || entry.split("/").some((part) => part === "." || part === "..")) {
        throw new Error(`writeScopes.${key} contains an invalid workspace-relative path: ${entry || "<empty>"}`);
      }
    }
    result[key] = normalized;
  }
  return result;
}

function parseProfile(task, supplied = {}) {
  const text = task.toLowerCase();
  const signals = inferDomainSignals(text);
  const inferredDomains = Object.keys(signals);
  const domains = unique(supplied.domains || inferredDomains);
  const risks = unique(supplied.risks || inferRisks(text));
  const taskClass = supplied.class || inferClass(text, domains);
  const write = supplied.write ?? inferWrite(taskClass, text);
  const explicitMultiAgent = supplied.explicitMultiAgent ?? hasAny(text, ["多智能体", "multi-agent", "多 agent", "工作流", "workflow", "编排", "orchestrate"]);
  const strongChange = hasAny(text, actionTerms);
  const testingFocused = domains.includes("testing")
    && domains.filter((domain) => domain !== "testing").every((domain) => codeDomains.has(domain))
    && isTestingFocusedTask(text);
  const scopeSignals = (testingFocused ? 0 : domains.length >= 3 ? 2 : domains.length >= 2 ? 1 : 0) + (strongChange && hasAny(text, ["新功能", "全量", "迁移", "重构", "架构", "integration", "集成"]) ? 1 : 0);
  const scores = {
    scope: scoreValue(supplied.scores?.scope, clamp(scopeSignals), "scores.scope"),
    crossDomainCoupling: scoreValue(supplied.scores?.crossDomainCoupling, clamp((testingFocused ? 0 : Math.max(0, domains.length - 1)) + (hasAny(text, couplingTerms) ? 1 : 0)), "scores.crossDomainCoupling"),
    uncertainty: scoreValue(supplied.scores?.uncertainty, clamp((hasAny(text, uncertaintyTerms) ? 1 : 0) + (hasAny(text, ["从零", "未知", "多个方案"]) ? 1 : 0)), "scores.uncertainty"),
    blastRadius: scoreValue(supplied.scores?.blastRadius, clamp((risks.length ? 1 : 0) + (risks.some((risk) => ["production", "destructive", "external"].includes(risk)) ? 1 : 0)), "scores.blastRadius"),
    validationBurden: scoreValue(supplied.scores?.validationBurden, clamp((write && domains.some((domain) => codeDomains.has(domain)) ? 1 : 0) + (!testingFocused && hasAny(text, validationTerms) ? 1 : 0)), "scores.validationBurden"),
  };
  const score = Object.values(scores).reduce((total, value) => total + value, 0);
  if (supplied.level !== undefined && !/^L[0-4]$/.test(supplied.level)) throw new Error("level must be one of L0, L1, L2, L3, or L4.");
  const riskMinimum = minimumRiskLevel({ risks, write });
  let numericLevel = supplied.level ? Math.max(levelNumber(supplied.level), riskMinimum) : inferLevel(score, { domains, risks, write, explicitMultiAgent });
  const mode = supplied.mode || "auto";
  const hardRisk = risks.some((risk) => ["production", "security", "destructive", "external", "privacy", "legal"].includes(risk));
  if (mode === "light" && !hardRisk) numericLevel = Math.min(numericLevel, 1);
  if (mode === "standard" && !hardRisk) numericLevel = Math.min(numericLevel, 2);
  numericLevel = Math.max(numericLevel, riskMinimum);
  if (write && numericLevel === 0) numericLevel = 1;
  return {
    outcome: supplied.outcome || task,
    class: taskClass,
    domains,
    risks,
    write,
    mode,
    explicitMultiAgent,
    scores,
    score,
    level: levelName(numericLevel),
    confidence: supplied.confidence ?? (domains.length || strongChange ? 0.78 : 0.55),
    acceptanceChecks: supplied.acceptanceChecks || [],
    openQuestions: supplied.openQuestions || [],
    writeScopes: normalizeWriteScopes(supplied.writeScopes),
    testingFocused,
    signals: {
      domains: signals,
      change: matchedTerms(text, actionTerms),
      uncertainty: matchedTerms(text, uncertaintyTerms),
      coupling: matchedTerms(text, couplingTerms),
    },
    rationale: [],
  };
}

function sourceGroupsFor(groupsManifest, id) {
  return unique(groupsManifest.byAgent?.[id]?.groups || []);
}

function taskTerms(text) {
  const terms = new Set(text.match(/[a-z0-9][a-z0-9+.#/-]{2,}/g) || []);
  for (const chunk of text.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let length = 2; length <= Math.min(4, chunk.length); length += 1) {
      for (let start = 0; start <= chunk.length - length; start += 1) terms.add(chunk.slice(start, start + length));
    }
  }
  return [...terms];
}

function candidateScore(agent, taskText, signals) {
  const terms = taskTerms(taskText);
  const haystack = `${agent.id} ${agent.description || ""} ${(agent.tags || []).join(" ")}`.toLowerCase();
  let score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
  for (const matches of Object.values(signals.domains || {})) {
    score += matches.reduce((total, term) => total + (haystack.includes(term) ? 2 : 0), 0);
  }
  if (taskText.includes(agent.id.toLowerCase())) score += 50;
  return score;
}

function chooseAgent({ catalogById, catalogAgents, groupsManifest, candidates, allowedGroups, taskText, signals, excludedIds = [], discoverSpecialists = false, domain }) {
  const excluded = new Set(excludedIds);
  const eligibleCandidates = (ids) => ids
    .map((id) => catalogById.get(id))
    .filter(Boolean)
    .filter((agent) => !excluded.has(agent.id))
    .map((agent) => ({ agent, sourceGroups: sourceGroupsFor(groupsManifest, agent.id) }))
    .filter(({ sourceGroups }) => sourceGroups.length)
    .filter(({ sourceGroups }) => !allowedGroups.length || sourceGroups.some((group) => allowedGroups.includes(group)))
    .sort((left, right) => candidateScore(right.agent, taskText, signals) - candidateScore(left.agent, taskText, signals) || left.agent.id.localeCompare(right.agent.id));
  const defaults = eligibleCandidates(unique(candidates));
  if (!discoverSpecialists || !allowedGroups.length) return defaults[0] || null;
  const specialistCandidates = catalogAgents
    .filter((agent) => !excluded.has(agent.id))
    .filter((agent) => (sourceGroupsFor(groupsManifest, agent.id)).some((group) => allowedGroups.includes(group)))
    .filter((agent) => (agent.tags || []).includes(domain) || agent.id.includes(domain))
    .map((agent) => ({ agent, sourceGroups: sourceGroupsFor(groupsManifest, agent.id) }))
    .filter(({ sourceGroups }) => sourceGroups.length)
    .map((entry) => ({ ...entry, relevance: candidateScore(entry.agent, taskText, signals) }))
    .filter((entry) => entry.relevance >= 2)
    .sort((left, right) => right.relevance - left.relevance || left.agent.id.localeCompare(right.agent.id));
  const specialist = specialistCandidates[0];
  const defaultScore = defaults[0] ? candidateScore(defaults[0].agent, taskText, signals) : -1;
  return specialist && specialist.relevance >= defaultScore + 2 ? specialist : (defaults[0] || null);
}

function defaultGroupForDomain(capabilities, domain) {
  return capabilities.domainGroups?.[domain]?.[0] || null;
}

function isContextDomain(profile, domain) {
  if (profile.testingFocused && domain !== "testing" && codeDomains.has(domain)) return true;
  return profile.write && profile.domains.some((candidate) => codeDomains.has(candidate)) && ["design", "product", "legal"].includes(domain);
}

function domainRank(profile, domain, index) {
  const signalScore = profile.signals.domains?.[domain]?.length || 0;
  const deliveryBias = codeDomains.has(domain) ? 3 : isContextDomain(profile, domain) ? 1 : 2;
  return signalScore * 10 + deliveryBias - index / 100;
}

function nativeGuidance(profile, taskText) {
  const playbooks = [];
  if (profile.scores.uncertainty || profile.class === "investigation") playbooks.push("agency-strategy/playbooks/phase-0-discovery.md");
  if (profile.explicitMultiAgent || levelNumber(profile.level) >= 3 || hasAny(taskText, ["架构", "strategy", "选型", "迁移"])) playbooks.push("agency-strategy/playbooks/phase-1-strategy.md");
  if (profile.write && hasAny(taskText, ["从零", "foundation", "脚手架", "基础设施"])) playbooks.push("agency-strategy/playbooks/phase-2-foundation.md");
  if (profile.write) playbooks.push("agency-strategy/playbooks/phase-3-build.md");
  if (profile.risks.length || levelNumber(profile.level) >= 2) playbooks.push("agency-strategy/playbooks/phase-4-hardening.md");
  if (profile.risks.includes("production") || profile.class === "deployment") playbooks.push("agency-strategy/playbooks/phase-5-launch.md");
  if (profile.class === "incident") playbooks.push("agency-strategy/playbooks/phase-6-operate.md");

  const runbooks = [];
  if (profile.class === "incident") runbooks.push("agency-strategy/runbooks/scenario-incident-response.md");
  if (profile.domains.includes("marketing")) runbooks.push("agency-strategy/runbooks/scenario-marketing-campaign.md");
  if (hasAny(taskText, ["startup", "mvp", "创业"])) runbooks.push("agency-strategy/runbooks/scenario-startup-mvp.md");
  if (levelNumber(profile.level) >= 3 && profile.write) runbooks.push("agency-strategy/runbooks/scenario-enterprise-feature.md");

  return {
    playbooks: unique(playbooks),
    runbooks: unique(runbooks),
    coordination: profile.explicitMultiAgent || levelNumber(profile.level) >= 2
      ? ["agency-strategy/coordination/agent-activation-prompts.md", "agency-strategy/coordination/handoff-templates.md"]
      : [],
  };
}

function createGroupSelection(profile, capabilities, groupsManifest, requestedGroups) {
  const knownGroups = new Set(Object.keys(groupsManifest.groups || {}));
  const requestedPrimary = requestedGroups.primary;
  const requestedSupporting = requestedGroups.supporting;
  const requestedAll = unique([...requestedPrimary, ...requestedSupporting]);
  for (const group of requestedAll) {
    if (!knownGroups.has(group)) throw new Error(`Unknown source group: ${group}`);
  }
  const strict = requestedAll.length > 0;
  const primary = [];
  const supporting = [];
  const evidence = [];
  const register = (group, tier, reason) => {
    if (!group || !knownGroups.has(group)) return;
    if (tier === "primary") {
      const supportingIndex = supporting.indexOf(group);
      if (supportingIndex >= 0) supporting.splice(supportingIndex, 1);
    }
    const target = tier === "primary" ? primary : supporting;
    if (!target.includes(group)) target.push(group);
    if (!evidence.some((entry) => entry.group === group && entry.reason === reason)) evidence.push({ group, tier, reason });
  };

  for (const group of requestedPrimary) register(group, "primary", "caller-declared primary group");
  for (const group of requestedSupporting) register(group, "supporting", "caller-declared supporting group");
  if (!strict && levelNumber(profile.level) > 0) {
    for (const domain of profile.domains) {
      if (profile.testingFocused && domain !== "testing" && codeDomains.has(domain)) continue;
      const group = defaultGroupForDomain(capabilities, domain);
      if (!group) continue;
      register(group, isContextDomain(profile, domain) ? "supporting" : "primary", `task domain: ${domain}`);
    }
  }
  return {
    primaryGroups: primary,
    supportingGroups: supporting,
    evidence,
    strict,
    requestedGroups: requestedAll,
    register,
  };
}

function resolveWriteScope(profile, slot, agentId, domain) {
  const keys = [agentId, slot, domain, "default"].filter(Boolean);
  for (const key of keys) {
    if (profile.writeScopes[key]?.length) return profile.writeScopes[key];
  }
  return [];
}

function makePromptBinding(agent, groupsManifest) {
  const source = groupsManifest.byAgent?.[agent.id];
  return {
    mode: "codex-custom-agent",
    agentType: agent.id,
    sourceFile: `assets/codex-agents/${agent.id}.toml`,
    runtimeFile: `.codex/agents/${agent.id}.toml`,
    sourcePath: source?.sourcePath || null,
    sha256: source?.promptSha256 || null,
  };
}

function buildComposer(catalog, capabilities, groupsManifest, profile, requestedGroups, task) {
  const catalogById = new Map(catalog.agents.map((agent) => [agent.id, agent]));
  const catalogAgents = catalog.agents;
  const taskText = task.toLowerCase();
  const groupSelection = createGroupSelection(profile, capabilities, groupsManifest, requestedGroups);
  const slots = [];
  const uncoveredCapabilities = [];
  const writerIds = new Set();

  function allowedGroupsFor(preferredGroups = []) {
    if (groupSelection.strict) {
      const requestedPreferredGroups = preferredGroups.filter((group) => groupSelection.requestedGroups.includes(group));
      return requestedPreferredGroups.length ? requestedPreferredGroups : groupSelection.requestedGroups;
    }
    return preferredGroups;
  }

  function registerSelectedGroups(sourceGroups, preferredGroups, reason, tier = "supporting") {
    const constrainedGroups = groupSelection.strict
      ? sourceGroups.filter((group) => groupSelection.requestedGroups.includes(group))
      : sourceGroups;
    const preferred = constrainedGroups.find((group) => preferredGroups.includes(group));
    const chosen = preferred || constrainedGroups[0];
    if (chosen) groupSelection.register(chosen, groupSelection.primaryGroups.includes(chosen) ? "primary" : tier, reason);
  }

  function addSlot({ slot, candidates, stage, access, evidence, domain, independent = false, required = true, preferredGroups = [], excludedIds = [] }) {
    const allowedGroups = allowedGroupsFor(preferredGroups);
    let selected = chooseAgent({
      catalogById,
      catalogAgents,
      groupsManifest,
      candidates: unique(candidates),
      allowedGroups,
      taskText,
      signals: profile.signals,
      excludedIds,
      discoverSpecialists: slot.startsWith("domain:"),
      domain,
    });
    const fallbackGroups = groupSelection.strict ? groupSelection.requestedGroups : [];
    const canFallBack = !selected && (groupSelection.strict
      ? fallbackGroups.some((group) => !allowedGroups.includes(group))
      : allowedGroups.length > 0);
    if (canFallBack) {
      selected = chooseAgent({
        catalogById,
        catalogAgents,
        groupsManifest,
        candidates: unique(candidates),
        allowedGroups: fallbackGroups,
        taskText,
        signals: profile.signals,
        excludedIds,
        discoverSpecialists: false,
        domain,
      });
    }
    if (!selected) {
      const entry = {
        slot,
        agentId: null,
        stage,
        required,
        independent,
        sourceGroups: allowedGroups,
        evidence,
        candidates: unique(candidates),
        reason: allowedGroups.length ? "No candidate belongs to the declared source groups." : "No catalog candidate is available.",
      };
      slots.push(entry);
      if (required) uncoveredCapabilities.push(entry);
      return entry;
    }

    const sourceGroups = groupSelection.strict
      ? selected.sourceGroups.filter((group) => groupSelection.requestedGroups.includes(group))
      : selected.sourceGroups;
    const writeScope = String(access).startsWith("write") ? resolveWriteScope(profile, slot, selected.agent.id, domain) : [];
    const entry = {
      slot,
      agentId: selected.agent.id,
      stage,
      access,
      required,
      independent,
      sourceGroups,
      evidence,
      candidates: unique(candidates),
      promptBinding: makePromptBinding(selected.agent, groupsManifest),
      ...(String(access).startsWith("write") ? {
        writeScope,
        ...(writeScope.length ? {} : { blockedBy: ["Resolve an exact workspace-relative write scope before execution."] }),
      } : {}),
    };
    slots.push(entry);
    if (String(access).startsWith("write")) writerIds.add(selected.agent.id);
    const selectionReason = canFallBack
      ? `${evidence[0] || slot}; no candidate belonged to preferred groups (${preferredGroups.join(", ")}), so the selected role's original group was added.`
      : (evidence[0] || slot);
    registerSelectedGroups(
      sourceGroups,
      preferredGroups,
      selectionReason,
      String(access).startsWith("write") ? "primary" : "supporting",
    );
    return entry;
  }

  const level = levelNumber(profile.level);
  const isCodeWork = profile.write && profile.domains.some((domain) => codeDomains.has(domain));
  const rankedDomains = profile.domains
    .map((domain, index) => ({ domain, rank: domainRank(profile, domain, index) }))
    .sort((left, right) => right.rank - left.rank || left.domain.localeCompare(right.domain));

  if (level > 0) {
    const supportedDomains = rankedDomains.filter(({ domain }) => capabilities.domainOwners?.[domain]);
    for (const { domain } of supportedDomains) {
      const candidates = capabilities.domainOwners[domain];
      const preferredGroups = capabilities.domainGroups?.[domain] || [];
      if (profile.testingFocused && domain !== "testing" && codeDomains.has(domain)) continue;
      if (isContextDomain(profile, domain)) {
        addSlot({
          slot: `decision:${domain}`,
          candidates,
          stage: "plan",
          access: "read-only",
          evidence: [`contextual ${domain} decision for a code change`],
          domain,
          preferredGroups,
        });
      } else {
        addSlot({
          slot: `domain:${domain}`,
          candidates,
          stage: profile.write ? "implement" : "discover",
          access: profile.write ? "write: owned files only" : "read-only",
          evidence: [`task domain: ${domain}`],
          domain,
          preferredGroups,
        });
      }
    }
    if (!supportedDomains.length && profile.write) {
      addSlot({
        slot: "domain:generic-engineering",
        candidates: capabilities.domainOwners?.genericEngineering || [],
        stage: "implement",
        access: "write: owned files only",
        evidence: ["implementation has no narrower mapped domain"],
        domain: "genericEngineering",
        preferredGroups: ["engineering"],
      });
    }
  }

  const needsOrchestration = (profile.explicitMultiAgent && (profile.domains.length >= 2 || profile.write)) || level >= 3;
  const needsArchitecture = level >= 3 && (profile.domains.length >= 2 || hasAny(taskText, ["架构", "迁移", "integration", "集成"]));
  if (needsOrchestration) {
    addSlot({
      slot: "governance:orchestration",
      candidates: capabilities.roles?.orchestration || [],
      stage: "plan",
      access: "read-only",
      evidence: [profile.explicitMultiAgent ? "explicit multi-agent workflow" : "L3/L4 dependency management"],
      preferredGroups: ["specialized"],
    });
  }
  if (level >= 4 && hasAny(taskText, ["流程", "状态机", "恢复", "workflow", "handoff"])) {
    addSlot({
      slot: "governance:workflow-architecture",
      candidates: capabilities.roles?.workflowArchitecture || [],
      stage: "plan",
      access: "read-only",
      evidence: ["high-complexity workflow or recovery path"],
      preferredGroups: ["specialized"],
    });
  }
  if (profile.domains.includes("ai") && (needsOrchestration || hasAny(taskText, ["智能体系统", "agent system", "agentic system"]))) {
    addSlot({
      slot: "governance:multi-agent-architecture",
      candidates: capabilities.roles?.multiAgentArchitecture || [],
      stage: "plan",
      access: "read-only",
      evidence: ["AI agent system topology"],
      preferredGroups: ["engineering"],
    });
  }
  if (needsArchitecture) {
    addSlot({
      slot: "decision:architecture",
      candidates: capabilities.roles?.softwareArchitecture || [],
      stage: "plan",
      access: "read-only",
      evidence: ["cross-domain architecture decision"],
      preferredGroups: ["engineering"],
    });
  }
  if (level >= 4 && profile.domains.length >= 3 && !profile.domains.includes("project-management")) {
    addSlot({
      slot: "governance:delivery-coordination",
      candidates: capabilities.roles?.deliveryCoordination || [],
      stage: "plan",
      access: "read-only",
      evidence: ["L4 delivery has multiple independent workstreams"],
      preferredGroups: ["project-management"],
    });
  }

  const isCodeReview = profile.class === "review" && profile.domains.some((domain) => codeDomains.has(domain));
  if ((isCodeWork && (level >= 2 || profile.risks.length)) || isCodeReview) {
    addSlot({
      slot: "quality:code-review",
      candidates: capabilities.roles?.codeReview || [],
      stage: "review",
      access: "read-only",
      evidence: [isCodeReview ? "requested code review" : "nontrivial code change or risk gate"],
      independent: true,
      preferredGroups: ["engineering"],
      excludedIds: [...writerIds],
    });
  }

  const needsValidation = isCodeWork && (level >= 2 || (!profile.testingFocused && (profile.domains.includes("testing") || hasAny(taskText, ["测试", "验收", "回归", "性能", "api", "接口"]))));
  if (needsValidation) {
    if (profile.domains.includes("backend")) {
      addSlot({ slot: "quality:api-validation", candidates: capabilities.roles?.apiValidation || [], stage: "validate", access: "read-only", evidence: ["API or service behavior change"], independent: true, preferredGroups: ["testing"], excludedIds: [...writerIds] });
    } else if (profile.domains.includes("frontend") && hasAny(taskText, ["无障碍", "accessibility", "wcag"])) {
      addSlot({ slot: "quality:accessibility", candidates: capabilities.roles?.accessibilityValidation || [], stage: "validate", access: "read-only", evidence: ["UI accessibility requirement"], independent: true, preferredGroups: ["testing"], excludedIds: [...writerIds] });
    } else if (hasAny(taskText, ["性能", "容量", "benchmark", "performance", "slo"])) {
      addSlot({ slot: "quality:performance", candidates: capabilities.roles?.performanceValidation || [], stage: "validate", access: "read-only", evidence: ["performance or capacity requirement"], independent: true, preferredGroups: ["testing"], excludedIds: [...writerIds] });
    } else if (profile.domains.includes("ai")) {
      addSlot({ slot: "quality:model-validation", candidates: capabilities.roles?.modelValidation || [], stage: "validate", access: "read-only", evidence: ["model or statistical behavior"], independent: true, preferredGroups: ["specialized"], excludedIds: [...writerIds] });
    } else {
      addSlot({ slot: "quality:reality-check", candidates: capabilities.roles?.realityCheck || [], stage: "validate", access: "read-only", evidence: ["independent behavior validation"], independent: true, preferredGroups: ["testing"], excludedIds: [...writerIds] });
    }
    if (level >= 3 || profile.risks.includes("production")) {
      addSlot({ slot: "quality:evidence", candidates: capabilities.roles?.testEvidence || [], stage: "validate", access: "read-only", evidence: ["high-impact validation evidence"], independent: true, preferredGroups: ["testing"], excludedIds: [...writerIds] });
    }
  }

  if (isCodeWork && profile.domains.includes("design")) {
    addSlot({ slot: "quality:design-review", candidates: capabilities.domainReviewers?.design || [], stage: "review", access: "read-only", evidence: ["design signal in a code change"], independent: true, preferredGroups: ["design"], excludedIds: [...writerIds] });
  }
  if (isCodeWork && profile.domains.includes("product")) {
    addSlot({ slot: "quality:product-review", candidates: capabilities.domainReviewers?.product || [], stage: "review", access: "read-only", evidence: ["product requirement signal in a code change"], independent: true, preferredGroups: ["product"], excludedIds: [...writerIds] });
  }
  if (!isCodeWork && level >= 2) {
    for (const domain of profile.domains) {
      const candidates = capabilities.domainReviewers?.[domain];
      if (candidates?.length) {
        addSlot({ slot: `quality:${domain}-review`, candidates, stage: "review", access: "read-only", evidence: [`independent ${domain} quality review`], independent: true, preferredGroups: capabilities.domainGroups?.[domain] || [], excludedIds: [...writerIds] });
      }
    }
  }

  if (profile.risks.includes("security")) {
    addSlot({ slot: "risk:security", candidates: capabilities.roles?.securityReview || [], stage: "review", access: "read-only", evidence: ["security, authentication, payment, or secret signal"], independent: true, preferredGroups: ["security", "engineering"], excludedIds: [...writerIds] });
  }
  if (profile.risks.includes("privacy")) {
    addSlot({ slot: "risk:privacy", candidates: capabilities.roles?.privacyReview || [], stage: "review", access: "read-only", evidence: ["personal or sensitive data signal"], independent: true, preferredGroups: ["specialized"], excludedIds: [...writerIds] });
  }
  if (profile.risks.includes("legal")) {
    addSlot({ slot: "risk:legal-compliance", candidates: capabilities.roles?.legalCompliance || [], stage: "review", access: "read-only", evidence: ["legal or compliance signal"], independent: true, preferredGroups: ["support", "legal"], excludedIds: [...writerIds] });
  }
  if (profile.domains.includes("ai") && profile.risks.includes("legal")) {
    addSlot({ slot: "risk:ai-compliance", candidates: capabilities.roles?.aiCompliance || [], stage: "review", access: "read-only", evidence: ["AI governance with compliance signal"], independent: true, preferredGroups: ["specialized"], excludedIds: [...writerIds] });
  }
  if (profile.risks.includes("production") || profile.class === "deployment") {
    addSlot({ slot: "risk:release-engineering", candidates: capabilities.roles?.releaseEngineering || [], stage: "plan", access: "read-only", evidence: ["production, deployment, or rollback signal"], independent: true, preferredGroups: ["engineering"], excludedIds: [...writerIds] });
    addSlot({ slot: "risk:reliability", candidates: capabilities.roles?.reliability || [], stage: "review", access: "read-only", evidence: ["production reliability signal"], independent: true, preferredGroups: ["engineering"], excludedIds: [...writerIds] });
  }
  if (profile.class === "incident") {
    addSlot({ slot: "risk:incident-command", candidates: capabilities.roles?.incidentCommand || [], stage: "plan", access: "read-only", evidence: ["incident or outage signal"], independent: true, preferredGroups: ["engineering"], excludedIds: [...writerIds] });
  }

  const activeSlots = slots.filter((slot) => slot.agentId);
  const phases = phaseOrder
    .map((name) => {
      const stageSlots = activeSlots.filter((slot) => slot.stage === name);
      const agents = [...new Map(stageSlots.map((slot) => {
        const key = slot.agentId;
        const existing = stageSlots.filter((candidate) => candidate.agentId === key);
        const isWriter = existing.some((candidate) => String(candidate.access).startsWith("write"));
        return [key, {
          id: key,
          slots: existing.map((candidate) => candidate.slot),
          access: isWriter ? "write: owned files only" : "read-only",
          sourceGroups: unique(existing.flatMap((candidate) => candidate.sourceGroups)),
          evidence: unique(existing.flatMap((candidate) => candidate.evidence)),
          promptBinding: existing[0].promptBinding,
          ...(isWriter ? {
            writeScope: unique(existing.flatMap((candidate) => candidate.writeScope || [])),
            blockedBy: unique(existing.flatMap((candidate) => candidate.blockedBy || [])),
          } : {}),
        }];
      })).values()];
      return agents.length ? { name, parallel: name !== "implement", agents } : null;
    })
    .filter(Boolean);

  const nodesByPhase = new Map(phases.map((phase) => [phase.name, phase.agents.map((agent) => `${phase.name}/${agent.id}`)]));
  const previousNodes = (names) => names.flatMap((name) => nodesByPhase.get(name) || []);
  for (const phase of phases) {
    for (const agent of phase.agents) {
      if (phase.name === "discover") agent.dependsOn = previousNodes(["plan"]);
      if (phase.name === "implement") agent.dependsOn = previousNodes(["plan", "discover"]);
      if (phase.name === "review") {
        const implementationNodes = previousNodes(["implement"]);
        agent.dependsOn = implementationNodes.length ? implementationNodes : previousNodes(["discover", "plan"]);
      }
      if (phase.name === "validate") {
        const validationPeers = (nodesByPhase.get("validate") || []).filter((node) => !node.endsWith(`/${agent.id}`));
        agent.dependsOn = agent.slots.includes("quality:evidence")
          ? unique([...previousNodes(["implement"]), ...validationPeers])
          : previousNodes(["implement"]);
      }
      agent.dependsOn ||= [];
      if (agent.blockedBy?.length === 0) delete agent.blockedBy;
    }
    if (phase.agents.some((agent) => (agent.dependsOn || []).some((dependency) => dependency.startsWith(`${phase.name}/`)))) {
      phase.parallel = false;
    }
  }

  const nodes = phases.flatMap((phase) => phase.agents.map((agent) => `${phase.name}/${agent.id}`));
  const dependencyDag = {
    nodes,
    edges: phases.flatMap((phase) => phase.agents.flatMap((agent) => (agent.dependsOn || []).map((from) => ({ from, to: `${phase.name}/${agent.id}`, reason: "stage prerequisite" })))),
  };
  const unresolvedWriteNodes = phases.flatMap((phase) => phase.agents
    .filter((agent) => String(agent.access).startsWith("write") && (!agent.writeScope || !agent.writeScope.length))
    .map((agent) => `${phase.name}/${agent.id}`));
  const executionReady = uncoveredCapabilities.length === 0 && unresolvedWriteNodes.length === 0;

  const selectedAgentIds = unique(activeSlots.map((slot) => slot.agentId));
  const requiredCapabilities = slots.filter((slot) => slot.required).map((slot) => ({
    slot: slot.slot,
    agentId: slot.agentId,
    stage: slot.stage,
    required: slot.required,
    independent: slot.independent,
    sourceGroups: slot.sourceGroups,
    evidence: slot.evidence,
    candidates: slot.candidates,
    ...(slot.reason ? { reason: slot.reason } : {}),
  }));
  const gates = [];
  if (profile.risks.includes("production")) gates.push({ id: "approval:production", type: "approval", before: ["implement"], description: "Obtain approval before a production change." });
  if (profile.risks.includes("destructive")) gates.push({ id: "approval:destructive", type: "approval", before: ["implement"], description: "Obtain approval before a destructive action." });
  if (profile.risks.includes("external")) gates.push({ id: "approval:external", type: "approval", before: ["implement"], description: "Obtain approval before an external side effect." });
  if (profile.risks.includes("security")) gates.push({ id: "review:security", type: "completion", requiredSlots: ["risk:security"], before: ["completion"], description: "Complete the independent security review before completion." });
  if (uncoveredCapabilities.length) gates.push({ id: "coverage:unresolved", type: "block", before: ["dispatch"], description: "Resolve uncovered capabilities before installation or dispatch." });
  if (unresolvedWriteNodes.length) gates.push({ id: "scope:unresolved", type: "block", before: ["dispatch"], description: "Resolve exact write scopes before dispatching a writer." });

  profile.rationale = [
    `score=${profile.score} from scope=${profile.scores.scope}, coupling=${profile.scores.crossDomainCoupling}, uncertainty=${profile.scores.uncertainty}, blastRadius=${profile.scores.blastRadius}, validation=${profile.scores.validationBurden}`,
    ...(profile.risks.length ? [`hard risks: ${profile.risks.join(", ")}`] : []),
    ...(profile.explicitMultiAgent ? ["explicit multi-agent request"] : []),
  ];
  return {
    schemaVersion: 2,
    profile,
    groupSelection: {
      primaryGroups: groupSelection.primaryGroups,
      supportingGroups: groupSelection.supportingGroups.filter((group) => !groupSelection.primaryGroups.includes(group)),
      evidence: groupSelection.evidence,
      strict: groupSelection.strict,
    },
    nativeGuidance: nativeGuidance(profile, taskText),
    agentBudget: { nominal: { L0: 0, L1: 1, L2: 4, L3: 6, L4: 8 }[profile.level], required: requiredCapabilities.filter((slot) => slot.agentId).length, selected: selectedAgentIds.length },
    requiredCapabilities,
    coverage: Object.fromEntries(requiredCapabilities.filter((slot) => slot.agentId).map((slot) => [slot.slot, slot.agentId])),
    uncoveredCapabilities,
    phases,
    dependencyDag,
    selectedAgentIds,
    promptBindings: Object.fromEntries(activeSlots.map((slot) => [slot.agentId, slot.promptBinding])),
    executionReadiness: {
      ready: executionReady,
      unresolvedWriteNodes,
      nextAction: executionReady ? "Install exact custom agents and validate the execution plan." : "Resolve exact writeScopes after repository discovery, then re-compose and validate in execution mode.",
    },
    gates,
    replanTriggers: ["new domain", "new risk", "contradictory evidence", "write-scope change", "acceptance failure"],
  };
}

const task = readOption("--task");
const output = readOption("--output");
const profileFile = readOption("--profile");
if (!task) {
  console.error("Usage: node compose-workflow.mjs --task <task summary> [--profile <profile.json>] [--groups <group,...>] [--primary-groups <group,...>] [--supporting-groups <group,...>] [--output <plan.json>]");
  process.exit(2);
}

try {
  const catalog = loadJson(readOption("--catalog", defaultCatalog));
  const capabilities = loadJson(readOption("--capabilities", defaultCapabilities));
  const groupsManifest = loadJson(readOption("--groups-manifest", defaultGroupsManifest));
  const suppliedProfile = profileFile ? loadJson(profileFile) : {};
  const legacyGroups = parseList(readOption("--groups"));
  const requestedGroups = {
    primary: unique([...parseList(readOption("--primary-groups")), ...parseList(suppliedProfile.primaryGroups), ...legacyGroups]),
    supporting: unique([...parseList(readOption("--supporting-groups")), ...parseList(suppliedProfile.supportingGroups)]),
  };
  const profile = parseProfile(task, suppliedProfile);
  const plan = buildComposer(catalog, capabilities, groupsManifest, profile, requestedGroups, task);
  const serialized = `${JSON.stringify(plan, null, 2)}\n`;
  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(path.resolve(output), serialized, "utf8");
  }
  console.log(serialized);
  process.exit(plan.uncoveredCapabilities.length ? 1 : 0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
