# Smart Agent Orchestrator

一个面向 Codex 的自适应多智能体编排 Skill。它先评估任务真实难度，再从 `agency-agents-zh` 的原始分组中选择最小且可验证的角色集合，并把每个节点绑定到精确的 Codex agent 提示词。

它不为简单任务强行创建团队，也不会在跨领域、测试、审查、合规或高风险任务中静默退化成只有前后端角色的计划。

## 能力

- 根据范围、跨域耦合、不确定性、影响面和验证负担，生成 L0--L4 工作流。
- 保留 `agency-agents-zh` 的 267 个原始 Codex agent 提示词、分组和来源哈希。
- 为每个计划节点生成精确的 `agentType`、TOML SHA-256、来源分组、依赖和写入范围。
- 让功能实现加测试覆盖自动包含实现 owner、独立代码审查和验证；单纯补测试仍保持窄流程。
- 强制严格分组约束。每个 capability 先在其首选原始分组中选择；只有调用方显式允许时才在其他分组中回退。
- 对生产、外部、破坏性和安全任务设置审批或审查 gate，并验证回执、审批顺序与产物写入范围。
- 同步并引用原项目的策略、playbook、runbook、协作模板与示例。

## 安装

将仓库克隆到 Codex Skill 目录：

```powershell
$skillRoot = Join-Path $env:USERPROFILE ".codex\skills\smart-agent-orchestrator"
git clone https://github.com/one-xl/smart-agent-orchestrator.git $skillRoot
```

重启 Codex 或重新加载 Skill 后，以下类型的任务会触发该 Skill：跨领域实现、需要独立审查或验证的变更、带风险门控的操作，以及需要重新规划的多智能体流程。

## 快速开始

为一个项目生成并验证工作流计划：

```powershell
$skillRoot = Join-Path $env:USERPROFILE ".codex\skills\smart-agent-orchestrator"
$projectRoot = (Resolve-Path ".").Path
$plan = Join-Path $projectRoot ".codex\routing-plan.json"

node "$skillRoot\scripts\compose-workflow.mjs" `
  --task "Implement a React settings page and add test coverage" `
  --output $plan

node "$skillRoot\scripts\validate-routing-plan.mjs" `
  --plan $plan `
  --catalog "$skillRoot\references\agent-catalog.json" `
  --groups-manifest "$skillRoot\references\agent-groups.json" `
  --mode routing
```

如果计划包含 writer，先确认精确写入范围，再安装并验证运行时 agent：

```powershell
node "$skillRoot\scripts\ensure-project-agents.mjs" --project $projectRoot --plan $plan

node "$skillRoot\scripts\validate-routing-plan.mjs" `
  --plan $plan `
  --catalog "$skillRoot\references\agent-catalog.json" `
  --groups-manifest "$skillRoot\references\agent-groups.json" `
  --runtime "$projectRoot\.codex\agents" `
  --mode execution
```

`executionReadiness.ready` 为 `false` 时，计划仍可用于路由讨论，但不得安装或派发 writer。通过 profile 中的 `writeScopes` 提供精确工作区相对路径后重新组合。

## 编排原则

| 等级 | 行为 |
| --- | --- |
| L0 | 主代理直接完成，不派发。 |
| L1 | 一个明确的窄域交付者或顾问。 |
| L2 | 多个实质工作流，或非平凡写入加独立审查/验证。 |
| L3 | 真实依赖、架构决策或硬风险下的分段 DAG。 |
| L4 | 生产、外部或不可逆操作的门控 DAG。 |

组合器输出的 `routing-plan.json` 包含 profile、分组选择依据、能力槽位、精确提示词绑定、依赖 DAG、gate、原生策略引用与执行就绪状态。完整字段契约见 [references/routing-contract.md](references/routing-contract.md)。

### 分组与精确提示词

`references/agent-groups.json` 是角色归属的规范事实。自动路由优先使用任务领域对应的原始组；审查、验证和风险角色会按实际来源加入 supporting group。`--groups`、`--primary-groups` 和 `--supporting-groups` 是严格约束，组合器不会跨出明确允许的范围。

每个被选角色都从 `assets/codex-agents/<agent-id>.toml` 绑定，并记录 SHA-256。执行前由 `ensure-project-agents.mjs` 安装到项目的 `.codex/agents/`，再由计划验证器核验运行时文件没有漂移。

### 写入边界与回执

writer 必须有互不重叠的工作区相对 `writeScope`。无法确认路径时，计划会添加 `scope:unresolved` gate，只能以 routing 模式验证。

完成执行后，验证回执中的角色绑定、分组、依赖、产物范围和审批顺序：

```powershell
node "$skillRoot\scripts\validate-execution-receipts.mjs" `
  --plan $plan `
  --receipts "$projectRoot\.codex\routing-receipts.json"
```

生产、外部和破坏性写入的 completed writer 需要带正整数 `sequence`；对应 approval 的 sequence 必须更早。

## 原始库同步

本仓库的角色、分组、策略与示例来自 [agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh)。先检查来源漂移，再显式应用更新：

```powershell
$source = "<absolute path to agency-agents-zh>"

node "$skillRoot\scripts\verify-source-provenance.mjs" --source $source
node "$skillRoot\scripts\sync-agency-library.mjs" --source $source
node "$skillRoot\scripts\sync-agency-library.mjs" --source $source --apply --prune
```

`--apply --prune` 会同步角色 TOML、策略和示例，并重建分组与目录索引。使用 `--prune` 是为了显式确认对已删除上游资产的移除。

## 验证

```powershell
node --test ".\tests\routing-workflow.test.mjs" ".\tests\integrity-scripts.test.mjs"
node ".\scripts\verify-agent-library.mjs"
node ".\scripts\verify-source-provenance.mjs" --source "<absolute path to agency-agents-zh>"
```

Skill 元数据可通过 Codex 自带的校验器检查：

```powershell
$env:PYTHONUTF8 = "1"
python "$env:USERPROFILE\.codex\skills\.system\skill-creator\scripts\quick_validate.py" .
```

## 目录结构

```text
smart-agent-orchestrator/
├── SKILL.md                    # Codex 触发条件和执行协议
├── agents/openai.yaml          # Skill UI 元数据
├── assets/codex-agents/        # 267 个精确 Codex agent TOML
├── references/                 # 分组、能力、目录、策略、示例和契约
├── scripts/                    # 组合、验证、安装、来源同步工具
└── tests/                      # 路由与完整性回归测试
```

## 来源与许可

角色定义、策略和示例保留其来自 `agency-agents-zh` 的来源信息与 SHA-256 校验。使用和再分发这些资产时，请遵循 [agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) 及其上游项目适用的许可条款。
