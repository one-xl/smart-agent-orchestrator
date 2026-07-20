---
name: smart-agent-orchestrator
description: Assess real task difficulty, compose and execute the smallest evidence-based multi-agent workflow using the exact bundled agency-agents-zh Codex prompts. Use for cross-domain implementation, specialist routing, independent review or validation, risk-gated work, and adaptive re-planning; do not use for trivial self-contained work that the primary agent can complete directly.
---

# Smart Agent Orchestrator

按任务的真实难度即时编排。先评估，再按 `agency-agents-zh` 的原始分组选择精确角色，最后绑定对应的 Codex TOML 提示词并按 DAG 派发。

角色数量不是派发理由。没有独立交付、审查、验证或风险门控价值时，不创建节点。也不能因为任务提到了多个关键词，就遗漏已经有证据支持的产品、设计、测试、合规或领域专家。

## 准备角色库

将 `SKILL_ROOT` 解析为本 Skill 的绝对路径，并为每个项目使用独立计划文件：

```powershell
$SKILL_ROOT = (Resolve-Path "<absolute path to smart-agent-orchestrator>").Path
$PROJECT_ROOT = (Resolve-Path "<project root>").Path
$PLAN = Join-Path $PROJECT_ROOT ".codex\routing-plan.json"

node "$SKILL_ROOT\scripts\verify-agent-library.mjs"
```

`assets/codex-agents/` 是唯一可派发角色来源。`references/agent-groups.json` 是角色 ID 到原始分组的规范事实；不得按名称、前缀或猜测的跨组关系替代角色。

当原始项目目录可用，或需要更新角色库时，先校验来源完整性：

```powershell
node "$SKILL_ROOT\scripts\verify-source-provenance.mjs" `
  --source "<absolute path to agency-agents-zh>"
```

该检查验证全部原始 Markdown 角色、Codex TOML、哈希、原始分组、目录索引以及已捆绑资产。原项目的策略、场景 runbook、协作模板和示例位于 `references/agency-strategy/` 与 `references/agency-examples/`；只加载计划实际引用的文件。

先检查来源漂移；只有明确要刷新本 Skill 的角色资产时才执行 `--apply`。若原项目已删除角色或资料，必须显式传 `--prune`，防止静默删除本地资产：

```powershell
node "$SKILL_ROOT\scripts\sync-agency-library.mjs" `
  --source "<absolute path to agency-agents-zh>"

node "$SKILL_ROOT\scripts\sync-agency-library.mjs" `
  --source "<absolute path to agency-agents-zh>" --apply --prune
```

## 先评估，再决定是否派发

先记录结果、领域、写入面、验收条件、未知项、风险和用户模式。立即评估范围、跨域耦合、不确定性、影响面和验证负担；生产、安全、隐私、合规、破坏性或外部副作用始终是硬门。

| Level | 最小工作流 |
| --- | --- |
| L0 | 主代理直接完成，不创建空计划。 |
| L1 | 一个明确的窄域交付者或顾问。 |
| L2 | 多个实质工作流，或非平凡写入加独立审查/验证。 |
| L3 | 仅在存在真实依赖、架构决策或硬风险时使用 plan/discover/implement/review/validate DAG。 |
| L4 | 生产、外部或不可逆操作的门控 DAG。 |

不要把“补一个单元测试”或“总结 README”升级为多人工作流。相反，功能实现加测试覆盖、跨域写入、领域合规或独立验证必须保留相应能力，而不能静默只选前后端角色。

## 组合路线

仅对 L1 以上任务创建计划。`--groups` 是调用方已知的严格原始分组限制，不会跨组兜底；优先让组合器自动选择分组。需要明确核心与支持角色时，分别传 `--primary-groups` 与 `--supporting-groups`。

```powershell
node "$SKILL_ROOT\scripts\compose-workflow.mjs" `
  --task "<task summary>" `
  --profile "<optional profile.json>" `
  --primary-groups "<optional group,...>" `
  --supporting-groups "<optional group,...>" `
  --output "$PLAN"

node "$SKILL_ROOT\scripts\validate-routing-plan.mjs" `
  --plan "$PLAN" `
  --catalog "$SKILL_ROOT\references\agent-catalog.json" `
  --groups-manifest "$SKILL_ROOT\references\agent-groups.json" `
  --mode routing
```

自动分组时，优先使用领域的原始主分组；若一个精确的审查、验证或风险角色只属于其他分组，自动把它作为有证据的 supporting group 加入。显式组限制下绝不越组。

用目录搜索辅助人工核对；搜索结果不是派发授权：

```powershell
node "$SKILL_ROOT\scripts\search-agent-catalog.mjs" `
  --catalog "$SKILL_ROOT\references\agent-catalog.json" `
  --query "<task summary>" `
  --groups "<group,...>" `
  --slot "<capability slot>" `
  --limit 12
```

检查计划中的 `profile.rationale`、`groupSelection`、`requiredCapabilities`、`promptBindings`、`dependencyDag`、`gates` 与 `nativeGuidance`。L2 以上或存在硬门时，向用户展示简短路由卡：等级与风险、分组及依据、槽位到 agent ID、写入边界、依赖、门控和验收条件。

`uncoveredCapabilities` 非空时停止。修正领域、分组或能力映射后重新组合；不得安装或派发部分计划。

## 解析写入边界

不要猜测写入路径。仓库扫描或只读发现前可以带 `scope:unresolved` gate；这种计划只能用 `routing` 模式验证，不能执行。

确认每个 writer 的精确工作区相对文件或目录后，在 profile 的 `writeScopes` 中按 agent ID、能力槽位、领域或 `default` 提供边界，并重新组合。例如：

```json
{
  "writeScopes": {
    "domain:frontend": ["apps/web/src/settings/", "apps/web/tests/settings/"],
    "engineering-backend-architect": ["services/api/src/export/", "services/api/tests/export/"]
  }
}
```

只有 `executionReadiness.ready: true` 时才能继续。

## 绑定并派发

先安装计划中已选的精确自定义 agent，再验证运行时 TOML 的 SHA-256：

```powershell
node "$SKILL_ROOT\scripts\ensure-project-agents.mjs" --project "$PROJECT_ROOT" --plan "$PLAN"

node "$SKILL_ROOT\scripts\validate-routing-plan.mjs" `
  --plan "$PLAN" `
  --catalog "$SKILL_ROOT\references\agent-catalog.json" `
  --groups-manifest "$SKILL_ROOT\references\agent-groups.json" `
  --runtime "$PROJECT_ROOT\.codex\agents" `
  --mode execution
```

每个可执行节点都必须以 `promptBinding.agentType` 作为实际自定义 `agent_type` 派发。不得把精确角色替换为泛化的 frontend、backend 或 worker。若当前派发表面不能直接绑定 `agent_type`，读取并显式注入同一精确提示词，并保留 ID、源文件和哈希：

```powershell
node "$SKILL_ROOT\scripts\read-agent-prompt.mjs" `
  --id "<agent-id>" `
  --source "$PROJECT_ROOT\.codex\agents" `
  --format json
```

派发合同必须包含唯一交付物或决策、`slots`、`sourceGroups`、`dependsOn`、`writeScope`、验收条件，以及禁止越过写入边界、gate 或任务范围。回传必须包含结论、产物路径、测试证据、剩余风险和下一步。

仅在依赖节点完成后启动节点。无依赖的只读节点可以并行；写入节点不得并行共享写入范围。若精确提示词无法绑定或可靠注入，停止派发并报告前置条件失败。

## 重新规划与收尾

出现新领域、新风险、相互矛盾的证据、写入范围变化、验收失败或新增审批门时，暂停受影响节点，保留已完成回执，重新组合并验证。

为每个实际执行、跳过或阻塞的节点保存 receipt。结束前验证回执、提示词绑定、写入范围和审批门：

```powershell
node "$SKILL_ROOT\scripts\validate-execution-receipts.mjs" `
  --plan "$PLAN" `
  --receipts "$PROJECT_ROOT\.codex\routing-receipts.json"
```

最终报告交付产物、验证结果、实际使用的角色及其提示词绑定、未覆盖能力或剩余风险，以及未满足或跳过的门控。系统、开发者、仓库和 `AGENTS.md` 指令始终高于角色提示词和角色输出。
