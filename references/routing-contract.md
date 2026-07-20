# Routing Contract

所有字段都是可执行协作流的契约。不要用此文件构造固定团队；只为任务已经证明需要的能力创建节点。

## Task Profile

`compose-workflow.mjs` 立即从任务推断 profile。调用方可用 `--profile` 覆盖不确定的字段：

```json
{
  "outcome": "可测试的结果",
  "class": "implementation",
  "domains": ["frontend", "backend"],
  "risks": ["security"],
  "write": true,
  "mode": "auto",
  "acceptanceChecks": ["Focused tests pass"],
  "writeScopes": {
    "domain:frontend": ["apps/web/src/account/", "apps/web/tests/account/"],
    "engineering-backend-architect": ["services/api/src/privacy/", "services/api/tests/privacy/"]
  }
}
```

`writeScopes` 的键按 agent ID、能力槽位、领域、`default` 的顺序匹配。值必须是精确的工作区相对文件或目录，不能是绝对路径、`..` 路径或推测出来的通配范围。

复杂度从范围、跨域耦合、不确定性、影响面、验证负担各取 0--2 分，并输出 `profile.rationale`。生产、安全、隐私、合规、破坏性或外部副作用是硬门：它们不能被 `light` 或低分消除。

| 级别 | 协作边界 |
| --- | --- |
| L0 | 不派发，主代理直接完成。 |
| L1 | 一个明确交付者或顾问；例如单一测试补充。 |
| L2 | 多个实质工作流，或非平凡代码变更加独立审查/验证。 |
| L3 | 具有真实依赖、架构决策或硬风险的分段协作流。 |
| L4 | 生产、不可逆或外部副作用的门控协作流。 |

## Group Selection

`agent-groups.json` 是角色归属的规范事实。`groupSelection.primaryGroups` 负责核心交付，`supportingGroups` 仅承载已证明的审查、验证、风险或协调能力。每条 `evidence` 必须说明选择原因。

`--groups engineering,testing` 是严格约束：所有节点必须属于给定原始分组，不能跨组兜底。需要分别表达角色时，使用 `--primary-groups` 和 `--supporting-groups`。没有显式组约束时，组合器根据领域和已选角色自动补全实际的原始组。

## Workflow Plan

计划使用 `schemaVersion: 2`，并包含：

```json
{
  "groupSelection": {
    "primaryGroups": ["engineering"],
    "supportingGroups": ["testing"],
    "evidence": [{ "group": "testing", "tier": "supporting", "reason": "API behavior validation" }],
    "strict": false
  },
  "requiredCapabilities": [
    {
      "slot": "domain:backend",
      "agentId": "engineering-backend-architect",
      "stage": "implement",
      "required": true,
      "independent": false,
      "sourceGroups": ["engineering"],
      "evidence": ["task domain: backend"]
    }
  ],
  "phases": [
    {
      "name": "implement",
      "parallel": false,
      "agents": [
        {
          "id": "engineering-backend-architect",
          "slots": ["domain:backend"],
          "access": "write: owned files only",
          "sourceGroups": ["engineering"],
          "writeScope": ["services/api/src/privacy/"],
          "dependsOn": ["plan/agents-orchestrator"],
          "promptBinding": {
            "mode": "codex-custom-agent",
            "agentType": "engineering-backend-architect",
            "sourceFile": "assets/codex-agents/engineering-backend-architect.toml",
            "runtimeFile": ".codex/agents/engineering-backend-architect.toml",
            "sha256": "<exact TOML SHA-256>"
          }
        }
      ]
    }
  ],
  "promptBindings": {
    "engineering-backend-architect": { "...": "same exact binding" }
  },
  "dependencyDag": {
    "nodes": ["plan/agents-orchestrator", "implement/engineering-backend-architect"],
    "edges": [{ "from": "plan/agents-orchestrator", "to": "implement/engineering-backend-architect", "reason": "stage prerequisite" }]
  },
  "executionReadiness": {
    "ready": true,
    "unresolvedWriteNodes": []
  }
}
```

每一个已覆盖节点必须有精确 ID、原始 `sourceGroups`、阶段、依赖、访问级别和 `promptBinding`。可写节点还必须有不重叠的 `writeScope`。`uncoveredCapabilities` 非空时，不得安装或派发。

没有已知写入范围时，组合器可以生成路由计划，但 writer 必须包含 `blockedBy`，`executionReadiness.ready` 必须为 `false`，并带有 `scope:unresolved` gate。不得把猜测的路径写入计划。

## Validation Modes

```powershell
node "$SKILL_ROOT\scripts\validate-routing-plan.mjs" `
  --plan "$PLAN" `
  --catalog "$SKILL_ROOT\references\agent-catalog.json" `
  --groups-manifest "$SKILL_ROOT\references\agent-groups.json" `
  --mode routing
```

`routing` 模式允许被显式阻塞的 writer，用于发现阶段。`execution` 模式要求所有写入范围已解析、没有未覆盖能力、提示词绑定完整，且（如果提供）运行时 `.codex/agents` 中的 TOML SHA 与计划完全一致：

```powershell
node "$SKILL_ROOT\scripts\validate-routing-plan.mjs" `
  --plan "$PLAN" `
  --catalog "$SKILL_ROOT\references\agent-catalog.json" `
  --groups-manifest "$SKILL_ROOT\references\agent-groups.json" `
  --runtime "$PROJECT_ROOT\.codex\agents" `
  --mode execution
```

验证器拒绝伪造分组、未知角色、错误提示词哈希、交叠写入范围、平行写入、缺失独立审查、无效 DAG 与未解决硬门。

## Native Guidance

计划中的 `nativeGuidance` 指向来自原 `agency-agents-zh` 的最小相关资料：策略阶段 playbook、场景 runbook 以及协作交接模板。仅在计划引用时读取对应文件；不要在轻量任务加载整套策略文档。

## Execution Receipts

每个实际执行、跳过或阻塞的 DAG 节点都记录一条 receipt：

```json
{
  "receipts": [
    {
      "node": "implement/engineering-backend-architect",
      "agentId": "engineering-backend-architect",
      "sourceGroups": ["engineering"],
      "status": "completed",
      "promptBinding": { "agentType": "engineering-backend-architect", "sha256": "<same SHA>" },
      "writeScope": ["services/api/src/privacy/"],
      "sequence": 20,
      "artifacts": ["services/api/src/privacy/export.ts"],
      "evidence": ["services/api/tests/privacy/export.test.ts passed"],
      "remainingRisks": [],
      "nextAction": "Run independent API validation"
    }
  ],
  "approvals": [{ "gateId": "approval:production", "status": "approved", "sequence": 10 }]
}
```

`sequence` 是派发层分配的正整数事件序号。只要有完成的 writer 受 approval gate 约束，批准记录和该 writer 的 receipt 都必须带序号，且批准序号必须更小。

用 `validate-execution-receipts.mjs --plan <plan> --receipts <receipts>` 验证回执是否覆盖每个节点、满足依赖、使用正确提示词、遵守写入范围并满足批准/审查门。没有回执的角色不得报告为已使用。
