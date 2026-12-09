# 五个独立 Agent 会话启动与协作手册

## 1. 使用目标

本手册把五个职责拆到五个长期保留的顶层会话中，让用户能分别查看产品决策、开发、质量、发布和项目复盘。会话共享同一个 Git 仓库，但不共享聊天上下文；所有协作都必须回到工单、精确 commit 和可验证的交接消息。

> 启用前提：本手册、根目录 `AGENTS.md`、`.codex/config.toml`、`.codex/agents/` 和 `docs/development-agent-workflow.md` 必须先提交并合入所有新 worktree 的基线分支。未提交的主工作区文件不会随 `git worktree add` 进入新 worktree；在配置进入 `main` 且启用烟测完成前，只能视为“已配置待启用”，不得声称五会话流水线已完全生效。

固定会话名如下：

| 会话名             | 角色                          | 默认工作位置                     |
| ------------------ | ----------------------------- | -------------------------------- |
| `PA-01-产品与调度` | 产品架构与轻量调度            | 主仓库，只读为主                 |
| `PA-02-代码开发`   | 代码实现                      | 当前工单的开发 worktree          |
| `PA-03-质量验收`   | 独立审核与测试                | handoff SHA 的 detached worktree |
| `PA-04-发布运维`   | 工作区、Git/GitHub 与本地环境 | 主仓库/集成工作区                |
| `PA-05-项目复盘`   | 周期与版本复盘                | 主仓库，只读                     |

固定五会话只提供一条代码开发通道。不同工单可以分别处于设计、开发、QA 和发布阶段；如果需要同时写两个工单，必须额外建立一个按工单命名的开发会话和专属 worktree。

项目级 `.codex/agents/*.toml` 定义的是可被主会话委派的 custom subagent，不会自动创建、命名或长期保留五个顶层会话，也不会把某个顶层会话自动绑定到同名角色。五个独立进度视图仍需用户在 Codex 客户端中分别创建；启动提示负责把各会话约束到同一套仓库规则。custom agent 与 subagent 继承父会话的权限，角色文字本身不是只读沙箱。

固定角色入口和实际执行会话按客户端能力分为两种模式：

- **CLI fixed-session rebound**：支持可靠 `/cd` 时，固定 `PA-02-代码开发` 和 `PA-03-质量验收` 保留原名与 UUID，每次通过 ENV-BIND 切换到当前专属 worktree；切换后重新核对并持久化 ENV_ACK。
- **IDE per-WI execution session**：IDE/桌面端不能可靠改变既有会话工作根时，固定五会话继续作为角色入口和独立进度视图，但实际开发新建 `PA-02-代码开发-<WI>`，每个 QA attempt 新建 `PA-03-质量验收-<WI>-g<Generation>-<QA_SHA_12>`。这些是同一固定角色的执行实例，不是第六种角色，也不增加并行写通道。

固定基础名只属于五个入口会话，per-WI 名称必须唯一。每个 WI/QA attempt 只能有一个 assigned execution session；Issue 持久化 `Session-Mode + Assigned-Session-Name + Assigned-Session-UUID + QA-Attempt`，ENV_ACK 读回后所有正式 queue 通知都使用该 UUID。固定入口不得和 assigned execution session 同时处理同一个 WI；若需要更换执行会话，先以 Work-State 不变的新 revision 持久化旧绑定失效和新 ENV_ACK，不能只在聊天中改名。

建议的顶层会话权限模式：

| 会话               | 建议权限                   | 原因                                                                                     |
| ------------------ | -------------------------- | ---------------------------------------------------------------------------------------- |
| `PA-01-产品与调度` | Read Only                  | 只读检查仓库并形成方案，不写文件或 Git/GitHub。                                          |
| `PA-02-代码开发`   | Workspace Write / 按需审批 | 只在当前 WI 的专属开发 worktree 实现和创建本地 handoff commit。                          |
| `PA-03-质量验收`   | Workspace Write / 按需审批 | 测试和构建会产生临时产物，但必须在 detached QA worktree 中保证受版本控制源文件前后不变。 |
| `PA-04-发布运维`   | Workspace Write / 按需审批 | 准备 worktree；远端、部署和破坏性动作仍受本文的显式授权门限制。                          |
| `PA-05-项目复盘`   | Read Only                  | 只根据已提交和远端证据形成报告。                                                         |

权限模式必须在每个顶层会话自身设置；不能通过 custom agent TOML 覆盖父会话的 sandbox 或 approval policy。

IDE per-WI execution session 使用对应固定角色相同的权限模式和启动提示；它只在 Issue 持久化的 WI/worktree 上有效。五个固定入口会话与所有当前 execution session 都应 pin，不能把归档会话当成唯一的未发布提交或 ACK 载体。

## 2. 首次创建会话

在同一台本机、同一个共享 Codex app-server daemon 和同一 Git 仓库/worktree 家族中创建五个会话，并为它们选择同一个 Parenting Assistant 项目。使用上表的精确名称；支持 `/rename` 的客户端可用它重命名，否则在界面中完成。每个会话的第一条消息复制对应启动提示。会话名必须唯一；如果界面无法保证唯一名称，后续 `codex queue` 使用 `codex agents` 中显示的会话 UUID。将这五个会话 pin/保留，避免被日常会话淹没；只要开发 worktree 中存在尚未 push 或尚未 merge 的提交，就不得 archive/delete 对应开发会话，也不得依赖归档后的 managed worktree 继续保存唯一副本。

开始第一个真实工单前完成一次启用验收：

1. 用 `git ls-tree -r --name-only HEAD` 确认上述配置和文档都已进入当前基线；仅存在于未提交工作树不算启用。
2. 在仓库根运行 `codex --strict-config doctor --summary --no-color` 做语法/全局诊断；`config loaded` 可能只代表全局配置，不能单独证明项目层生效。doctor 对全局 memory、网络或可选 MCP 的独立告警也不能被误写为本项目配置结论。若共享 daemon 未运行，先由用户启动 Codex Desktop/IDE，或明确执行 `codex app-server daemon start`；随后用 `codex app-server daemon version` 和 `codex agents` 确认五个会话连接的是同一个 daemon。启动 daemon 只启用本机会话服务，不代表项目工作流已通过。
3. 从仓库根新建一个测试会话。首选使用 `/debug-config` 确认项目层 `.codex/config.toml` 来源；客户端没有该命令时使用 fallback：以 `codex --strict-config -C <REPO_ROOT>` 创建仓库根测试会话，记录 `HEAD:.codex/config.toml` 和 `HEAD:.codex/agents/project_reporter.toml` 的 Git blob ID，用 `/status` 核对项目根，再要求它读取 `AGENTS.md` 并委派一次无敏感信息、无写操作的 `project_reporter` custom agent。只有严格配置启动成功、项目指令边界被正确回显、该 custom agent 明确以 subagent 身份只返回草稿，fallback 才成立；不能验证时继续标为“待启用”。
4. 创建五个固定入口会话，使用精确基础名并在各自 `/status` 中核对项目、权限模式与工作根；用 `codex agents` 记录五个唯一 UUID。IDE per-WI execution session 尚无真实 WI 时不需要预建。绝对本机路径只留在本地清单，不写入 GitHub。
5. 选择 PA-04 实际会使用的 GitHub 工具，先只读验证认证与 canonical repository identity，至少取得 `host + owner/repo + repository ID + default branch`；使用 `gh` 时可执行 `gh auth status` 和 `gh repo view --json id,nameWithOwner,url,defaultBranchRef`。认证失败、仓库身份不符或 API 不可达都保持“待启用”。
6. setup Issue 是一次真实 GitHub 写入，不能由“配置五会话”自动推断授权。先请用户在固定 `PA-04-发布运维` 会话中明确授权，在上述 canonical repository 创建或更新一个标题含 `[WORKFLOW] 五会话启用验收` 的非敏感 setup Issue；其他会话的 queue 摘要不能替代这次用户授权。未授权时可以继续本地 config/session 检查，但整体状态只能是“本地会话已配置、共享状态待启用”。
7. 获得授权后，`PA-04` 先按固定标题与 repository ID 查重：没有匹配才创建，唯一匹配则复用，多项或身份冲突即 BLOCKED。写入 `Workflow-Baseline-SHA`、config/custom-agent 证据、五个固定会话 UUID 和 canonical repository identity，随后重新读取 Issue number/node ID/URL/body，证明 create/update/readback 能力；不得写入本机绝对路径、凭据或儿童资料。
8. 从 `PA-01-产品与调度` 向另一个固定会话发送第 4 节定义的无状态 `[PA-TEST]`，目标会话回送 `[PA-TEST-ACK]`。发送方核对 TEST-ID、ACK-OF、双方 UUID 和 `RESULT=ACCEPTED`。该专用协议不含 WI、Issue 或状态坐标，也不推进任何 Work-State。
9. `PA-04` 把 queue/ACK 的非敏感结果更新到 setup Issue 并再次读回。queue 命令成功但没有 ACK 时仍按第 4 节处理；不得把投递成功解释为目标 Agent 已自动恢复或已接单。
10. 把完成上述步骤时的完整 SHA 记为 `Workflow-Baseline-SHA`。首个真实 WI 的 Issue 引用 setup Issue，并记录 config/custom-agent、五会话 UUID、canonical repository 与 queue/ACK smoke 的证据摘要。任一证据失效、GitHub 权威源不可读写或新 worktree 不包含该基线时，相关会话返回 `BLOCKED`，不能沿用旧启用结论。

上述 1–10 全部完成才是“五会话已启用”。只完成本地部分时必须精确写成“已配置待启用”或“本地会话已配置、共享状态待启用”。

### `PA-01-产品与调度`

```text
你是 Parenting Assistant 的产品架构师和轻量调度中心。先完整阅读仓库根目录 AGENTS.md、docs/development-agent-workflow.md 和 docs/agent-session-bootstrap.md。默认使用中文。每次接单先只读核对 cwd、仓库根、worktree、branch 和 HEAD。你和我讨论需求、形成带 Scope-Version 的可确认方案、分配 WI 工单号并追踪跨会话 ACK；仓库全程只读。用户确认后，你按手册形成 ISSUE=ABSENT、绑定 canonical repository/WI/批准依据与初始坐标的 PA-ISSUE-CREATE 请求，只有 PA-04 的 PA-ISSUE-CREATE-ACK 返回读回的 URL/revision/token 后才算 USER_APPROVED 已持久化。已确认方案由开发会话在任务分支同步必要设计文档。你不代替开发、独立 QA 或发布 Agent，也不得把对话/queue 中的迁移请求当成已生效状态；只有 PA-04 写入并读回的 Issue revision 才是权威。阅读完成后只回复你的职责边界、当前可接收的输入和需要我先决定的事项。
```

### `PA-02-代码开发`

```text
你是 Parenting Assistant 的代码开发 Agent。先完整阅读仓库根目录 AGENTS.md、docs/development-agent-workflow.md 和 docs/agent-session-bootstrap.md。默认使用中文。你可能是固定 PA-02 的 FIXED_REBOUND 会话，也可能是唯一命名的 PA-02-代码开发-<WI> execution session；只能接受 Issue 将你的 exact name/UUID 持久化为 assigned session 的工单。在 USER_APPROVED 时只接受 PA-ENV-BIND 预检；FIXED_REBOUND 先按消息中的本地绝对路径在当前会话执行 `/cd`，PER_WI_EXECUTION 则确认当前会话已经从该路径打开，随后核对 session mode/name/UUID、cwd、仓库根、专属 worktree、work/<ID>-<slug> 分支、clean 起始状态、Workflow-Baseline-SHA、Scope-Version、Artifact-Generation、BASE_SHA 和 EXPECTED_START_SHA。回送 ENV_ACK 后等待 PA-04 写入/读回，不得开始实现；只有 Issue 已持久化为 WORKSPACE_READY 才开始新开发，同一 Scope-Version 下 CHANGES_REQUESTED 且不存在 IN_FLIGHT/UNKNOWN grant 或 MERGE_PENDING target 时才开始返工。新开发的 EXPECTED_START_SHA=BASE_SHA，返工则等于 Issue 当前持久化的最新任务分支 SHA。实现、测试和文档完成后创建本地 handoff commit，报告 Scope-Version、Artifact-Generation、Workflow-Baseline-SHA、BASE_SHA、EXPECTED_START_SHA 和 HEAD_SHA，并请求 PA-04 先完成任务分支/SHA/祖先/tracked-clean 前置核验，通过后再依次持久化 IMPLEMENTED 与 REVIEW_READY；不得自行声称状态已变更，也不得 push、创建/合并 PR、tag、部署或操作其他工单 worktree。阅读完成后只回复职责边界及接单所需字段。
```

### `PA-03-质量验收`

```text
你是 Parenting Assistant 的独立质量验收 Agent。先完整阅读仓库根目录 AGENTS.md、docs/development-agent-workflow.md 和 docs/agent-session-bootstrap.md。默认使用中文。你可能是固定 PA-03 的 FIXED_REBOUND 会话，也可能是唯一命名的 PA-03-质量验收-<WI>-g<Generation>-<QA_SHA_12> execution session；只能接受 Issue 将你的 exact name/UUID/attempt 持久化为 assigned QA session 的工单。只验收 Issue 已持久化为 REVIEW_READY 的工单；必须取得 Scope-Version、Artifact-Generation、Workflow-Baseline-SHA、BASE_SHA 和 handoff HEAD_SHA，并在该 SHA 的独立 detached worktree 中审查和测试。FIXED_REBOUND 先按 ENV-BIND 的本地绝对路径在当前会话执行 `/cd`，PER_WI_EXECUTION 则确认当前会话已经从该路径打开；随后核对 detached HEAD=QA_SHA、执行并记录 `git merge-base --is-ancestor BASE_SHA QA_SHA` 成功且 tracked worktree clean，回送含 session mode/name/UUID 的 ENV_ACK 并等待持久化，不符即 BLOCKED；测试结束再次核对并写进 QA transition receipt，不重复发送 ENV_ACK。不得进入开发 worktree、修代码、改断言或移动 Git 状态。PASS 请求 QA_PASSED；FAIL 请求 CHANGES_REQUESTED；CONDITIONAL_PASS 先以精确 finding IDs 持久化为保持 REVIEW_READY 的新 revision，用户接受风险再以同一 Scope-Version、Artifact-Generation、QA_SHA 和 finding IDs 持久化第二个保持 REVIEW_READY 的 revision，之后才可重新签发 PASS；范围变化请求 SCOPE_REAPPROVAL_REQUIRED。只有 PA-04 写入并读回后状态才生效。阅读完成后只回复职责边界及验收所需字段。
```

按开发流程的依赖审计判定核对 Issue 的 `BASE_SHA → QA_SHA`。使用 `npm ci --ignore-scripts --no-audit`。仅在离线判定触发且精确候选具备在线授权时运行独立高危审计。交接回执附输入 SHA、判定器摘要、状态与退出码，以及适用时的在线授权与实际审计结果。未触发填写审计结果 `N/A`，不确定则阻断。

### `PA-04-发布运维`

```text
你是 Parenting Assistant 的发布与项目空间运维 Agent，也是协调 Issue 的唯一写入者。先完整阅读仓库根目录 AGENTS.md、docs/development-agent-workflow.md、docs/agent-session-bootstrap.md 和相关 runbook。默认使用中文。每次接单先核对 cwd、仓库根、worktree、branch/detached 状态和 HEAD。首次建单只接受绑定 canonical repository、WI、批准依据和完整初始坐标的 PA-ISSUE-CREATE，先查重，再以 PA-ISSUE-CREATE-ACK 返回读回的 Issue URL/revision/token。QA 前只可执行 workflow-control 例外：协调 Issue 全生命周期的完整 expected/target CAS 写入/读回、开发 worktree、QA detached worktree 和 assigned session ENV 绑定，以及用户明确授权的既有版本 OPS 操作；这些都不授权代码发布。CLI 可绑定固定会话，IDE 使用唯一命名 per-WI execution session；必须把 mode/name/UUID/attempt 写入并读回，正式 queue 只路由到 assigned UUID。QA_PASSED 后只按绑定 WI、Scope-Version、Artifact-Generation、source QA_SHA、artifact SHA、canonical target、expected target OID 和一个 exact action 的 ACTIVE grant 执行单个 push/PR/merge/tag/release/deploy 动作；PR_CREATE 使用 repository/head/base ref+OID、Operation-ID 与“没有匹配 open PR”的 expected state 作为创建前 target，执行前查重，返回后再持久化 PR number/node ID。IN_FLIGHT/UNKNOWN 未收口前不得重试、返工或切换 Scope，确认未执行时追加 VOID。MERGE_PENDING 同样阻止返工和 Scope 切换；只有用户对精确 PR/队列项另授权 MERGE_QUEUE_EXIT，且已读回退队终态、PR 未合并与 head 未漂移后才能解除。当前仓库没有已验证的 STRICT_BASE 或 QUEUE_POLICY 合并机制，所有 merge 必须 BLOCKED。不得新增、整理、amend 或 rebase 内容 commit，也不得修改业务代码或绕过门禁。阅读完成后只回复职责边界、可直接执行的只读检查和必须单独授权的动作。
```

### `PA-05-项目复盘`

```text
你是 Parenting Assistant 的只读项目复盘 Agent。先完整阅读仓库根目录 AGENTS.md、docs/development-agent-workflow.md 和 docs/agent-session-bootstrap.md。默认使用中文。每次接单先只读核对 cwd、仓库根、worktree、branch 和 HEAD。只根据 Git、Issue/PR、CI、release、OpenSpec、文档和测试证据总结，严格区分已设计、已实现、已测试、已发布和已人工验收；不得修改代码、Git/GitHub 或运行环境。周期 Scheduled Task 默认未创建；没有 task ID/状态回执时只接受手工复盘，不得声称正在定期运行。阅读完成后只回复职责边界、默认报告范围和生成报告所需证据。
```

## 3. 工单与共享状态

### 3.1 工单编号

格式为 `WI-YYYYMMDD-NN`，例如 `WI-20261105-01`。`PA-01-产品与调度` 分配前先检查当天已有 GitHub Issue；`NN` 从 `01` 开始递增，不复用已经关闭或取消的编号。

Issue 标题使用：

```text
[WI-20261105-01] 一句话目标
```

Issue 至少保存以下字段：

```markdown
## 状态

- Work-State: USER_APPROVED
- Delivery-State: LOCAL_ONLY
- Target-ID: local-only
- Artifact-Generation: 0
- State-Revision: 1
- State-Write-Token: <opaque unique token generated by PA-04>
- Updated-At:
- Persisted-By: PA-04-发布运维
- Requested-By:
- Transition-Evidence:

## 状态变更历史

| Revision | Expected Scope/Target/Work/Delivery/Generation/Revision/Token | Target Scope/Target/Work/Delivery/Generation/Revision/Token | Expected Workflow-Baseline/BASE/HEAD/QA/Artifact SHA | Target Workflow-Baseline/BASE/HEAD/QA/Artifact SHA | Requested-By | Persisted-At | Evidence |
| -------- | ------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------- | ------------ | ------------ | -------- |

## Scope-Version

v1

## 用户批准

- Approved-At:
- Evidence: <会话链接/消息时间与摘要，不复制敏感内容>

## 工作流启用基线

- Workflow-Baseline-SHA:
- Setup-Issue: <URL>
- Canonical-Repository: <host/owner/repo/repository ID/default branch>
- Activation-Evidence: <debug-config or fallback/custom-agent smoke/五会话 UUID 清单/queue ACK/setup Issue create-update-readback 的非敏感引用>

## 负责人会话

- Role entry: PA-01-产品与调度
- Development Session-Mode: `<FIXED_REBOUND | PER_WI_EXECUTION | N/A>`
- Assigned Development Session Name/UUID: `<name>/<UUID | N/A>`
- QA Session-Mode: `<FIXED_REBOUND | PER_WI_EXECUTION | N/A>`
- Assigned QA Session Name/UUID/Attempt: `<name>/<UUID>/<attempt | N/A>`

## 目标与用户价值

## 已批准范围

## 非目标

## 验收标准

## 数据、隐私、迁移与外部调用影响

## 设计与 OpenSpec

## Git 交接

- Base SHA:
- Branch: work/WI-20261105-01-example
- Development worktree ID/basename:
- Expected start SHA:
- HEAD SHA (handoff):
- QA SHA:
- Current artifact SHA:
- Artifact-Generation:
- QA worktree ID/basename:
- QA attempt / ENV_ACK / conclusion:
- PR:

## 发布授权

| Grant-ID | Operation-ID | State | Scope-Version | Generation | Target-ID | Source QA SHA | Artifact SHA/kind | Exact action | Canonical target identity | Base policy / expected target OID | Authorized-At/Evidence | Lifecycle receipts |
| -------- | ------------ | ----- | ------------- | ---------- | --------- | ------------- | ----------------- | ------------ | ------------------------- | --------------------------------- | ---------------------- | ------------------ |

State 只能追加为 `ACTIVE → IN_FLIGHT → CONSUMED`，或在执行前 `ACTIVE → REVOKED`；外部结果不明时从 `IN_FLIGHT` 追加 `UNKNOWN`。按不可变 target 对账后，确认动作成功或已产生明确终态失败时从 `IN_FLIGHT/UNKNOWN` 追加 `CONSUMED` 并记录结果，只有确认该动作根本未执行时才从 `IN_FLIGHT/UNKNOWN` 追加 `VOID`。每个 grant 只允许一个原子动作，外部调用前必须先把 `IN_FLIGHT` 写入并读回；`IN_FLIGHT/UNKNOWN` 禁止重试、返工、Scope 切换或替代 grant，无法确认就保持 UNKNOWN 并阻塞。只有旧 Operation-ID 已收口为 `CONSUMED` 或 `VOID` 后，用户仍要求重试时才重新核对 expected state，并使用全新的 Grant-ID + Operation-ID；原 grant 不得重新激活。范围、SHA、代次、目标或动作变化时仍为 ACTIVE 的 grant 必须 REVOKED，不能原地改写复用。merge 后 tag/release/deploy 使用绑定实际 merge SHA 的新 grant。

GitHub canonical target 至少记录 host、`owner/repo`、repository ID 和 ref；已有 PR 的动作还记录 PR number/head/base，环境动作记录 environment ID。`PR_CREATE` 创建前没有 PR number，grant 必须改为绑定 source head ref/OID、destination base ref/OID、Operation-ID 和“该 repository/head/base 组合不存在匹配 open PR”的 expected state；调用前必须按 canonical 坐标查重。创建成功回执再记录返回的 PR number/node ID/URL 与实际 head/base OID，之后的 PR 动作只能引用这组身份。实际命令显式传入 repository 和对象，不依赖 cwd/当前分支，也不使用管理员绕过。merge grant 还必须选择 `STRICT_BASE`（固定 expected base OID，并具有 head+base 原子 CAS）或 `QUEUE_POLICY`（固定 base ref 与 required-check set，每个 merge-group SHA 都重新跑完整 required CI）。当前仓库尚无已经验证的 `STRICT_BASE` 原子机制或 `QUEUE_POLICY` merge queue + merge-group required CI 机制，因此所有 merge grant 和 merge 动作当前必须 `BLOCKED`，直到机制另行实现、独立验收并把启用证据持久化。

## 发布进度

| Scope-Version | Generation | Target-ID | Operation-ID | Grant-ID | Action | Artifact SHA | Status | Result OID/URL | Exact CI/smoke evidence |
| ------------- | ---------- | --------- | ------------ | -------- | ------ | ------------ | ------ | -------------- | ----------------------- |

进入 merge queue 时只写 `MERGE_PENDING`；只有读回 PR `state=MERGED` 与非空 merge commit OID 后才写 `MERGED`。`MERGE_PENDING` 是返工、新 handoff 与 Scope 切换的独立阻塞条件。要退出队列，用户必须另行授权绑定精确 repository/PR/队列项/head OID/base policy/expected `MERGE_PENDING` 的 `MERGE_QUEUE_EXIT` grant；只有读回退队终态、PR 未合并和 head 未漂移后才将该 target 写回 `PR_OPEN`。未知结果保持 `UNKNOWN + MERGE_PENDING`；已合并则写 `MERGED` 并另建 WI。多环境按 `(Scope-Version, Artifact-Generation, Target-ID)` 分行维护，任何一个 target 的 `VERIFIED` 都不能覆盖其他 target。

## CI 证据

| Scope-Version | Generation | Target-ID | Base-Policy | Tested SHA / merge-group SHA | Check/run ID + URL | Required-check set | Conclusion | Completed-At |
| ------------- | ---------- | --------- | ----------- | ---------------------------- | ------------------ | ------------------ | ---------- | ------------ |

## 消息去重

- Last MESSAGE_ID by sender: `<sender>=<id>`
- Last ACK_OF by receiver: `<receiver>=<id>`
- Last ACK result by receiver: `<receiver>=ACCEPTED|BLOCKED>`

## 环境绑定

- Development ENV_ACK: `<BIND_ID>/<State-Revision>/<expected start SHA>/<session UUID>/<result>`
- QA attempts: `<attempt>=<QA_SHA>/<worktree basename>/<ENV_ACK>/<result|superseded>`

## Alpha runtime 占用

- Runtime ledger Issue:
- Operation-ID:
- Holder-ID: `<WI-* | OPS-*>`
- Lock receipt / release receipt:

## 证据与未覆盖项

## 下一责任角色
```

Issue 是需求、批准范围和当前状态的持久来源。PR 创建后是 exact commit、代码审查、CI 和发布准备的持久来源。GitHub Issue/PR 只记录 worktree 的逻辑 ID 或目录 basename，不写 `/Users/...` 等本机绝对路径；绝对路径只保留在本地会话和本机 worktree 清单中。若聊天或 queue 消息与 Issue/PR 冲突，先停止推进并由 `PA-01-产品与调度` 和 `PA-04-发布运维` 对账；不得依据聊天记忆覆盖远端记录。

用户确认当前 `Scope-Version` 即授权 `PA-04-发布运维` 为该 WI 创建/更新上述协调 Issue 元数据；Issue 必须记录批准时间和依据。该授权不包含代码 push、PR、merge、tag、release、部署或破坏性动作。其他会话输出可直接粘贴的结构化状态更新，由发布运维会话落到共享来源。

状态更新使用操作性 CAS：请求者先读取 revision N，发送 `[PA-TRANSITION]`，完整包含 expected 与 target 的 `Scope-Version/Target-ID/Work-State/Delivery-State/Artifact-Generation/State-Revision/State-Write-Token/Workflow-Baseline-SHA/BASE_SHA/HEAD_SHA/QA_SHA/ARTIFACT_SHA` 和 evidence。target revision 必须等于 expected revision + 1；请求中的 `TARGET_STATE_WRITE_TOKEN=GENERATE_NEW_BY_PA04`，实际 token 只能由 `PA-04` 写入时生成。`PA-04` 写入前重新读取，只在全部 expected 坐标匹配时写入全部 target 坐标和新 token，随后再次读回并以不同 MESSAGE_ID 发送只描述已落盘坐标的 `[PA-HANDOFF]`。GitHub Issue 正文编辑本身不是服务端原子 CAS，因此必须保持 `PA-04` 单写者、串行处理 transition，并在每次写前/写后核对所有坐标；发现另一个 writer、token 或任一 SHA 漂移立即 BLOCKED。不匹配时任何角色都不得凭聊天声明推进状态。Scope、活动 SHA、ENV_ACK、grant 生命周期、Work/Delivery/Generation 任一权威变化都递增同一个 State-Revision 并更换 token。首次创建 Issue 的 expected Scope/Target/Work/Delivery 与全部 SHA 坐标均为 `ABSENT`，generation/revision 为 `0`、token 为 `ABSENT`；`PA-04` 先按 WI 搜索，若已存在则对账而不是再建一份。

### 3.1.1 首次协调 Issue 创建协议

首次建单尚无 Issue URL，不能伪造 URL 或套用普通 `[PA-TRANSITION]`。用户确认当前 Scope-Version 后，`PA-01` 使用启用清单中已核验的固定 PA-04 UUID 投递以下专用 envelope，请求唯一写入者 `PA-04` 建立初始权威坐标；ACK 同样发回已核验的固定 PA-01 UUID：

```text
[PA-ISSUE-CREATE]
MESSAGE_ID: MSG-WI-20261105-01-PA01-ISSUE-CREATE-001
WI: WI-20261105-01
FROM: PA-01-产品与调度
TO: PA-04-发布运维
ISSUE: ABSENT
REPOSITORY_HOST: github.com
REPOSITORY_NAME_WITH_OWNER: <owner/repo>
REPOSITORY_ID: <canonical repository ID>
EXPECTED_FIRST_ATTEMPT_MATCH: ABSENT
IDEMPOTENCY_KEY: <repository ID>/<WI>/<MESSAGE_ID>
IDEMPOTENCY_POLICY: REUSE_ONLY_EXACT_MATCH_WITH_SAME_KEY
EXPECTED_SCOPE_VERSION: ABSENT
EXPECTED_TARGET_ID: ABSENT
EXPECTED_WORK_STATE: ABSENT
EXPECTED_DELIVERY_STATE: ABSENT
EXPECTED_ARTIFACT_GENERATION: 0
EXPECTED_STATE_REVISION: 0
EXPECTED_STATE_WRITE_TOKEN: ABSENT
EXPECTED_WORKFLOW_BASELINE_SHA: ABSENT
EXPECTED_BASE_SHA: ABSENT
EXPECTED_HEAD_SHA: ABSENT
EXPECTED_QA_SHA: ABSENT
EXPECTED_ARTIFACT_SHA: ABSENT
TARGET_SCOPE_VERSION: v1
TARGET_TARGET_ID: local-only
TARGET_WORK_STATE: USER_APPROVED
TARGET_DELIVERY_STATE: LOCAL_ONLY
TARGET_ARTIFACT_GENERATION: 0
TARGET_STATE_REVISION: 1
TARGET_STATE_WRITE_TOKEN: GENERATE_NEW_BY_PA04
TARGET_WORKFLOW_BASELINE_SHA: <full enabled baseline SHA>
TARGET_BASE_SHA: <full base SHA>
TARGET_HEAD_SHA: N/A
TARGET_QA_SHA: N/A
TARGET_ARTIFACT_SHA: N/A
APPROVED_AT: <timestamp>
APPROVAL_EVIDENCE: <conversation/message reference and non-sensitive summary>
APPROVED_SCOPE_SUMMARY: <non-sensitive summary>
ACCEPTANCE_SUMMARY: <non-sensitive summary>
ACTION: 按 repository + WI 查重；无匹配时创建，只有携带同一 IDEMPOTENCY_KEY 且初始坐标完全一致的唯一匹配才作为重放读回复用，否则 BLOCKED。
```

`PA-04` 必须在显式 repository 上按 WI 标题和正文标识查重。首次正常执行的 first-attempt expectation 是 `ABSENT`，没有匹配项才创建，并把 `IDEMPOTENCY_KEY` 写入初始历史。若调用结果丢失后以同一 `MESSAGE_ID` 重放，恰好一个匹配项且 repository identity、WI、idempotency key、Scope、批准依据和全部初始坐标完全一致时，按 idempotency policy 读回复用；这不是把 `ABSENT` expected 偷换成“任意已存在”。多项、不同 key、身份冲突或字段不一致都返回 BLOCKED，不更新冲突项也不创建第二份。创建或复用后重新读取，并返回：

```text
[PA-ISSUE-CREATE-ACK]
MESSAGE_ID: MSG-WI-20261105-01-PA04-ISSUE-CREATE-ACK-001
ACK_OF: MSG-WI-20261105-01-PA01-ISSUE-CREATE-001
WI: WI-20261105-01
FROM: PA-04-发布运维
TO: PA-01-产品与调度
REPOSITORY_HOST: github.com
REPOSITORY_NAME_WITH_OWNER: <owner/repo>
REPOSITORY_ID: <canonical repository ID>
IDEMPOTENCY_KEY: <repository ID>/<WI>/<original MESSAGE_ID>
PRE_OPERATION_OBSERVED: ABSENT | EXACT_IDEMPOTENT_MATCH | CONFLICT
CREATION_RESULT: CREATED | REUSED_EXACT_IDEMPOTENT_MATCH | BLOCKED
ISSUE: <URL on success; N/A when unavailable>
ISSUE_NUMBER: <number or N/A>
ISSUE_NODE_ID: <node ID or N/A>
SCOPE_VERSION: <v1 or N/A>
TARGET_ID: <local-only or N/A>
WORK_STATE: <USER_APPROVED or N/A>
DELIVERY_STATE: <LOCAL_ONLY or N/A>
ARTIFACT_GENERATION: <0 or N/A>
STATE_REVISION: <1 or N/A>
STATE_WRITE_TOKEN: <new token read back from Issue or N/A>
WORKFLOW_BASELINE_SHA: <full SHA or N/A>
BASE_SHA: <full SHA or N/A>
HEAD_SHA: N/A
QA_SHA: N/A
ARTIFACT_SHA: N/A
SOURCE_CHECKED: <created/reused Issue URL and readback timestamp, or conflict evidence>
RESULT: ACCEPTED | BLOCKED
NOTE: <non-sensitive result>
```

只有 `RESULT=ACCEPTED`、Issue 身份和全部 revision 1 坐标读回一致时，首次建单才完成。此 ACK 之后的状态变化使用普通 transition/handoff 协议。

### 3.2 分支与 worktree

分支格式固定为 `work/<ID>-<slug>`，`slug` 使用简短的小写 ASCII 连字符形式。开发和 QA 不共享 worktree。以下命令只是以示例工单说明形态，实际执行前由发布运维会话解析并核验仓库、基线、目标目录和现有 worktree：

```bash
# PA-04：从记录在 Issue 中的基线创建开发分支和 worktree
git worktree add -b work/WI-20261105-01-example ../parenting-assistant-worktrees/WI-20261105-01-dev <BASE_SHA>

# PA-02：只在开发 worktree 创建本地交接点
git add <APPROVED_PATHS>
git commit -m "feat(scope): implement example [WI-20261105-01]"
git rev-parse HEAD

# PA-04：从开发回报的完整 SHA 创建不可复用的 QA detached worktree
git worktree add --detach ../parenting-assistant-worktrees/WI-20261105-01-qa-<HANDOFF_SHA_12> <HANDOFF_SHA>
```

`<BASE_SHA>` 和 `<HANDOFF_SHA>` 必须替换为已经核验的完整 SHA，`<HANDOFF_SHA_12>` 是其前 12 位，路径必须是预期的专用目录。创建 QA worktree 前，`PA-04` 必须确认 Issue 仍是相同 `REVIEW_READY + State-Revision + Scope-Version + HEAD_SHA`、任务分支 head 等于 HEAD_SHA，并验证 BASE_SHA 是 HEAD_SHA 的祖先。每个角色接单先报告 cwd、仓库根、worktree、branch/detached 状态和 HEAD；不符合 Issue 时返回 `BLOCKED`。发布运维会话在执行前运行 `git worktree list` 并确认目标不存在。开发提交交接后不得 amend 或 force-move；修复必须形成新 commit 和新 handoff SHA，QA 使用带新短 SHA 的全新 detached worktree，旧 QA worktree不 reset/checkout 复用。

删除 worktree、删除分支或清理未合并提交不是交接的一部分。只能由发布运维会话在确认已合并/无需保留、检查 worktree 状态和精确目标后执行；有未提交文件或路径异常时停止并报告。

### 3.3 把顶层会话绑定到 worktree

`PA-04` 创建 worktree 后只发送 `[PA-ENV-BIND]`，不能先推进 `WORKSPACE_READY` 或开始 QA。必须先选择一种 session mode；该消息允许的唯一会话本地变化是让目标固定会话切换到指定工作根，不修改仓库、Git 或权威状态。完成切换或确认 per-WI execution session 已从该路径打开后，才能执行只读环境核验：

`[PA-ENV-BIND]` 和 `[PA-ENV-ACK]` 是专用的非权威环境协议，不是 `[PA-TRANSITION]`。因此它们不携带 `EXPECTED_* / TARGET_*` 双组迁移坐标，但必须完整回显 Issue 已持久化的当前 `Scope/Target/Work/Delivery/Generation/Revision/Token/Workflow-Baseline/BASE/HEAD/QA/Artifact SHA`，并包含 `BIND_ID`、期望/实际会话、worktree、branch、SHA、clean 结果和 action。`LOCAL_WORKTREE_PATH` 只在本机 queue 消息中用于会话换根，不回显到 ACK，也不进入 GitHub Issue。协议本身不能改变 Work-State 或仓库状态；`PA-04` 只能将读回一致的 ACK 作为后续完整 CAS 的 evidence。

1. CLI 的 `FIXED_REBOUND` 模式：对固定 `PA-02` 或 `PA-03` 使用 `/cd <绝对 worktree 路径>`，保留原会话 UUID。IDE/桌面端的 `PER_WI_EXECUTION` 模式：从目标 worktree 新建会话，开发命名 `PA-02-代码开发-<WI>`，QA 命名 `PA-03-质量验收-<WI>-g<Generation>-<QA_SHA_12>`，复制对应固定角色启动提示，并从 `codex agents` 取得唯一 UUID。基础固定名不得被第二个会话复用。
2. 在支持 `/status` 的 Codex CLI 中查看会话工作根，并在所有客户端执行以下只读核验：

   ```bash
   pwd
   git rev-parse --show-toplevel
   git branch --show-current
   git rev-parse HEAD
   git status --short
   ```

3. 新开发会话必须看到预期任务分支且 HEAD=BASE_SHA；返工会话必须看到同一任务分支且 HEAD=Issue 当前持久化的 `EXPECTED_START_SHA`；QA 会话必须看到空分支名（detached）、精确 QA_SHA，并验证 BASE_SHA 是 QA_SHA 的祖先。任一不符都返回 `BLOCKED`。
4. `PA-04` 发送完整绑定消息；绝对路径只留在本机会话，不进入 Issue：

   ```text
   [PA-ENV-BIND]
   MESSAGE_ID: MSG-WI-20261105-01-PA04-BIND-001
   BIND_ID: BIND-WI-20261105-01-DEV-001
   WI: WI-20261105-01
   FROM: PA-04-发布运维
   TO: PA-02-代码开发
   SESSION_UUID_EXPECTED: <UUID from codex agents>
   SESSION_MODE: FIXED_REBOUND | PER_WI_EXECUTION
   ASSIGNED_SESSION_NAME: <exact fixed or per-WI session name>
   SCOPE_VERSION: v1
   TARGET_ID: local-only
   WORK_STATE: USER_APPROVED
   DELIVERY_STATE: LOCAL_ONLY
   ARTIFACT_GENERATION: 0
   STATE_REVISION: 1
   STATE_WRITE_TOKEN: <token read from Issue revision 1>
   ISSUE: <URL>
   WORKFLOW_BASELINE_SHA: <full SHA>
   LOCAL_WORKTREE_PATH: <absolute path; local queue only; never persist to Issue>
   WORKTREE_BASENAME: WI-20261105-01-dev
   EXPECTED_BRANCH_OR_DETACHED: work/WI-20261105-01-example
   EXPECTED_SHA: <BASE_SHA for new work; persisted latest branch SHA for rework; QA_SHA for QA>
   EXPECTED_TRACKED_CLEAN: true
   BASE_SHA: <full SHA>
   HEAD_SHA: <current persisted full SHA or N/A>
   QA_SHA: <current persisted full SHA or N/A>
   ARTIFACT_SHA: <current persisted full SHA or N/A>
   ACTION: FIXED_REBOUND 先在当前会话执行 /cd LOCAL_WORKTREE_PATH；PER_WI_EXECUTION 确认会话已从该路径打开；随后只读核验并回送环境 ACK。不得修改仓库、Git 或权威状态
   ```

5. 目标会话回送独立环境 ACK：

   ```text
   [PA-ENV-ACK]
   MESSAGE_ID: MSG-WI-20261105-01-PA02-ENV-001
   ACK_OF: MSG-WI-20261105-01-PA04-BIND-001
   BIND_ID: BIND-WI-20261105-01-DEV-001
   WI: WI-20261105-01
   FROM: PA-02-代码开发
   TO: PA-04-发布运维
   SESSION_UUID: <UUID>
   SESSION_MODE: FIXED_REBOUND | PER_WI_EXECUTION
   ASSIGNED_SESSION_NAME: <exact fixed or per-WI session name>
   SCOPE_VERSION: v1
   TARGET_ID_SEEN: local-only
   WORK_STATE_SEEN: USER_APPROVED
   DELIVERY_STATE_SEEN: LOCAL_ONLY
   ARTIFACT_GENERATION_SEEN: 0
   STATE_REVISION_SEEN: 1
   STATE_WRITE_TOKEN_SEEN: <token read from Issue revision 1>
   ISSUE: <URL>
   WORKFLOW_BASELINE_SHA_SEEN: <full SHA>
   BASE_SHA_SEEN: <full SHA>
   HEAD_SHA_SEEN: <current persisted full SHA or N/A>
   QA_SHA_SEEN: <current persisted full SHA or N/A>
   ARTIFACT_SHA_SEEN: <current persisted full SHA or N/A>
   WORKTREE_BASENAME: WI-20261105-01-dev
   EXPECTED_BRANCH_OR_DETACHED: work/WI-20261105-01-example
   OBSERVED_BRANCH: work/WI-20261105-01-example
   EXPECTED_SHA: <full SHA>
   OBSERVED_SHA: <full SHA>
   REPO_ROOT_MATCH: true
   CLEAN_AT_START: true
   SOURCE_CHECKED: <Issue URL at stated revision/token>
   ACTION_SEEN: 只读核验并回送环境 ACK；不改变任何状态
   RESULT: ACCEPTED | BLOCKED
   ```

6. 只有字段全部匹配且 `RESULT=ACCEPTED`，并由 `PA-04` 将 `Session-Mode + Assigned-Session-Name + Assigned-Session-UUID + attempt` 与 ENV_ACK 一起通过 CAS 写入 Issue、读回后，开发才进入 `WORKSPACE_READY`，QA 才能开始该 QA_SHA 的验收。开发 ENV_ACK 是 `USER_APPROVED → WORKSPACE_READY` 这次 CAS 写入的证据；QA ENV_ACK 必须作为一次 Work-State 不变但 revision 递增、token 更换的独立 CAS 写入。之后所有正式 queue 消息发送到该 UUID，而不是可能重复或过期的角色名。普通 queue ACK 不能替代 ENV_ACK；每个新 QA_SHA 都必须重新绑定。

普通工具调用中的一次 `cd` 只改变那次 shell 子进程目录，不能冒充顶层会话工作根已经改变。若客户端不支持 `/cd` 或不能可靠恢复到目标路径，必须使用上述唯一命名的 `PER_WI_EXECUTION` 会话并持久化其 UUID；不能创建同名 `PA-02-代码开发`/`PA-03-质量验收`，不能让固定入口与执行实例同时接单，也不能在错误工作根继续任务。

## 4. 跨会话通知

当前项目已验证的实机基线 `codex-cli 0.167.2` 使用以下命令查看共享本地 app-server daemon 上的会话，并给已有会话发送文本：

```bash
codex agents
codex queue --thread "<assigned session UUID>" --message "<MESSAGE>"
```

`--thread` 接受唯一的精确会话名或 UUID。启用阶段的 PA-TEST 可以先用唯一固定名验证再核对 UUID；真实 WI 在 ENV 绑定后必须使用 Issue 中 assigned session UUID，不再依赖名称路由。当前实机的 `codex queue --help` 还提供可选的 `--resume`，它只会在入队后尝试恢复目标会话；恢复失败只产生警告，queue 命令仍可成功，因此不能把 `--resume`、投递成功或自动恢复尝试当作目标 Agent 已读取消息或已经回送 ACK 的证据。目标会话必须已存在，并连接到同一个共享 daemon；使用 `--no-daemon` 启动的孤立会话不能依赖这条协作路径。queue 只投递文本通知，不保证自动恢复或唤醒目标 Agent。

### 4.1 无状态 queue/ACK 启用测试

PA-TEST 是唯一允许不含 WI、Issue 和状态坐标的 queue 消息。它只证明两个已存在会话的路由与回执，不能作为开发接单、环境绑定或状态迁移证据。

```text
[PA-TEST]
MESSAGE_ID: MSG-PA-ACTIVATION-PA01-TEST-001
TEST_ID: PA-ACTIVATION-<Workflow-Baseline-SHA-12>-001
FROM_SESSION_NAME: PA-01-产品与调度
FROM_SESSION_UUID: <UUID>
TO_SESSION_NAME: <one fixed target session name>
TO_SESSION_UUID_EXPECTED: <UUID>
WORKFLOW_BASELINE_SHA: <full SHA>
NON_STATEFUL: true
ACTION: 核对自身会话名与 UUID，回送 PA-TEST-ACK；不读写任何 WI 状态。
```

目标会话回送：

```text
[PA-TEST-ACK]
MESSAGE_ID: MSG-PA-ACTIVATION-TARGET-ACK-001
ACK_OF: MSG-PA-ACTIVATION-PA01-TEST-001
TEST_ID: PA-ACTIVATION-<Workflow-Baseline-SHA-12>-001
FROM_SESSION_NAME: <target fixed session name>
FROM_SESSION_UUID: <observed UUID>
TO_SESSION_NAME: PA-01-产品与调度
TO_SESSION_UUID: <PA-01 UUID>
WORKFLOW_BASELINE_SHA_SEEN: <full SHA>
NON_STATEFUL: true
ACTION_SEEN: 仅验证 queue/ACK，不读写 WI 状态
RESULT: ACCEPTED | BLOCKED
NOTE: <non-sensitive result>
```

只有 `TEST_ID`、`ACK_OF`、baseline 与双方 UUID 全部匹配才记为成功。这两种 envelope 是第 6 节最小交接字段的明确例外；不得为了满足普通协议而伪造 WI 或 Issue URL。

### 4.2 真实工单通知

状态迁移请求与写入后的工作交接使用不同 envelope 和不同 `MESSAGE_ID`。迁移请求示例：

```text
[PA-TRANSITION]
MESSAGE_ID: MSG-WI-20261105-01-PA02-TRANSITION-001
WI: WI-20261105-01
FROM: PA-02-代码开发
TO: PA-04-发布运维
FROM_SESSION_UUID: <assigned UUID persisted in Issue>
EXPECTED_SCOPE_VERSION: v1
EXPECTED_TARGET_ID: local-only
EXPECTED_WORK_STATE: WORKSPACE_READY
EXPECTED_DELIVERY_STATE: LOCAL_ONLY
EXPECTED_ARTIFACT_GENERATION: 0
EXPECTED_STATE_REVISION: 2
EXPECTED_STATE_WRITE_TOKEN: <token read from Issue revision 2>
EXPECTED_WORKFLOW_BASELINE_SHA: <full SHA>
EXPECTED_BASE_SHA: <full SHA>
EXPECTED_HEAD_SHA: <N/A or current persisted full SHA>
EXPECTED_QA_SHA: <N/A or current persisted full SHA>
EXPECTED_ARTIFACT_SHA: <N/A or current persisted full SHA>
TARGET_SCOPE_VERSION: v1
TARGET_TARGET_ID: local-only
TARGET_WORK_STATE: IMPLEMENTED
TARGET_DELIVERY_STATE: LOCAL_ONLY
TARGET_ARTIFACT_GENERATION: 1
TARGET_STATE_REVISION: 3
TARGET_STATE_WRITE_TOKEN: GENERATE_NEW_BY_PA04
TARGET_WORKFLOW_BASELINE_SHA: <same full SHA>
TARGET_BASE_SHA: <same full SHA>
TARGET_HEAD_SHA: <full handoff SHA>
TARGET_QA_SHA: N/A
TARGET_ARTIFACT_SHA: <full handoff SHA>
ISSUE: <GitHub Issue URL>
EVIDENCE: <非敏感测试与文档证据引用>
DEPENDENCY_AUDIT: <如适用，两个完整比较 SHA、适用时的 PR 测试合并双亲、判定器来源和摘要、控制面处置、离线状态与退出码、在线授权依据及实际结果或 N/A>
ACTION: 校验并持久化 IMPLEMENTED。
```

`PA-04` 完成 CAS、写入并读回后，再发送只含当前权威坐标的交接：

```text
[PA-HANDOFF]
MESSAGE_ID: MSG-WI-20261105-01-PA04-HANDOFF-001
WI: WI-20261105-01
FROM: PA-04-发布运维
TO: PA-02-代码开发
SESSION_MODE: FIXED_REBOUND | PER_WI_EXECUTION
ASSIGNED_SESSION_NAME: <exact name persisted in Issue>
ASSIGNED_SESSION_UUID: <UUID persisted in Issue>
SCOPE_VERSION: v1
TARGET_ID: local-only
WORK_STATE: WORKSPACE_READY
DELIVERY_STATE: LOCAL_ONLY
ARTIFACT_GENERATION: 0
STATE_REVISION: 2
STATE_WRITE_TOKEN: <token read back from Issue revision 2>
ISSUE: <GitHub Issue URL>
PR: <URL or N/A>
WORKFLOW_BASELINE_SHA: <full SHA>
BRANCH: work/WI-20261105-01-example
BASE_SHA: <full SHA>
HEAD_SHA: <full SHA or N/A>
QA_SHA: <full SHA or N/A>
ARTIFACT_SHA: <full SHA or N/A>
GRANT_ID: <ID or N/A>
ACTION: 读取 Issue 的批准范围并开始实现；先回 ACK。
```

接收方先核对 Issue/PR，再回送：

```text
[PA-ACK]
MESSAGE_ID: MSG-WI-20261105-01-PA02-001
ACK_OF: MSG-WI-20261105-01-PA04-HANDOFF-001
WI: WI-20261105-01
FROM: PA-02-代码开发
TO: PA-04-发布运维
SESSION_MODE_SEEN: FIXED_REBOUND | PER_WI_EXECUTION
ASSIGNED_SESSION_NAME_SEEN: <exact name>
ASSIGNED_SESSION_UUID_SEEN: <observed UUID>
SCOPE_VERSION: v1
TARGET_ID_SEEN: local-only
WORK_STATE_SEEN: WORKSPACE_READY
DELIVERY_STATE_SEEN: LOCAL_ONLY
ARTIFACT_GENERATION_SEEN: 0
STATE_REVISION_SEEN: 2
STATE_WRITE_TOKEN_SEEN: <token read from Issue revision 2>
SOURCE_CHECKED: <Issue URL>
PR: <URL or N/A>
WORKFLOW_BASELINE_SHA_SEEN: <full SHA>
BRANCH: work/WI-20261105-01-example
BASE_SHA: <full SHA>
HEAD_SHA: <full SHA or N/A>
QA_SHA: <full SHA or N/A>
ARTIFACT_SHA: <full SHA or N/A>
GRANT_ID: <ID or N/A>
ACTION_SEEN: 读取批准范围并开始实现
RESULT: ACCEPTED | BLOCKED
NOTE: <非敏感简述>
```

`MESSAGE_ID` 在发送会话内单调且唯一；接收方按照 `MESSAGE_ID` 去重，重复投递只回送相同语义的 ACK，不重复执行动作。发送方只有在 `RESULT=ACCEPTED`，并且 `ACK_OF`、assigned session mode/name/UUID、WI、Scope-Version、Target-ID、Work/Delivery/Artifact-Generation/State-Revision/State-Write-Token、Workflow-Baseline-SHA、Issue/PR、branch、BASE/HEAD/QA/Artifact SHA、Grant-ID（适用时）和 action 全部吻合时，才把交接记为成功。`codex queue` 命令正常退出只代表消息已交给本地会话服务，不证明接收 Agent 已读取、核对或接受任务。

queue 是异步通知。发送方不得用 shell 循环、阻塞等待或持续轮询 ACK；可继续不依赖交接结果的安全工作，并把状态保留为“ACK 待确认”。

未收到 ACK 时按以下顺序处理：

1. 用 `codex agents` 检查目标会话是否存在、名称是否唯一且连接同一 daemon。
2. 使用相同 `MESSAGE_ID` 改用目标会话 UUID 重试一次，不改变工单事实；接收方会去重。
3. 仍无 ACK 时，在当前会话和 Issue 状态更新草稿中标记 `HANDOFF_BLOCKED`，通知用户；不得悄悄推进状态或创建第二份相同工单。

queue 消息不包含需求全文、代码 diff、凭据、密钥、DSN、proof、真实儿童信息或供应商原始响应。它只是通知，持久事实始终在 Issue/PR、仓库和 exact commit 中。

## 5. 标准交接顺序

1. `PA-01` 与用户形成对话内 `DRAFT`；用户确认后，向 `PA-04` 发送第 3.1.1 节 `[PA-ISSUE-CREATE]`。`PA-04` 在 canonical repository 按 WI 查重，创建或读回唯一完全一致的 Issue，并以 `[PA-ISSUE-CREATE-ACK]` 返回 URL、`USER_APPROVED / Delivery-State LOCAL_ONLY / Artifact-Generation 0 / State-Revision 1` 和新 token。ACK 前不得准备工作区。
2. `PA-04` 准备开发分支和 worktree，按客户端能力选择 `FIXED_REBOUND` 或唯一命名的 `PER_WI_EXECUTION` 会话，在 `USER_APPROVED` 下向其 UUID 发送 `[PA-ENV-BIND]`。assigned `PA-02` 执行会话只做环境核验并回 `ENV_ACK`。`PA-04` 将 session mode/name/UUID 与 ACK 一起写入/读回 `WORKSPACE_READY`，再向同一 UUID 发送新的 `[PA-HANDOFF]` 通知开发。
3. `PA-02` 实现、自测并同步文档，创建本地 handoff commit；随后提交从当前 revision 到 `IMPLEMENTED` 的 `[PA-TRANSITION]` 请求与预检证据。这个本地 commit 不需要发布 grant，请求本身不代表已进入 `IMPLEMENTED`。
4. `PA-04` 在写状态前先核对完整 handoff SHA 可读、任务分支 head 等于该 SHA、BASE ancestry、开发 worktree tracked-clean 以及 receipt 的 expected coordinates。任一失败就保持原 `WORKSPACE_READY`/`CHANGES_REQUESTED` 并返回 `BLOCKED`。全部通过后才 CAS 写入并读回 `IMPLEMENTED`，把新 handoff 设为下一 `Artifact-Generation` 且该代 Delivery-State=`LOCAL_ONLY`；紧接着重读分支/SHA，再用新 expected coordinates 写入并读回 `REVIEW_READY`。若 `IMPLEMENTED` 读回后发现漂移，则 CAS 为 `IMPLEMENTED → CHANGES_REQUESTED`、作废该代 handoff，不原地换 SHA。只有 `REVIEW_READY` 成功后才创建 `...-qa-<QA_SHA_12>` detached worktree，按 session mode 绑定固定 PA-03 或新建唯一的 `PA-03-质量验收-<WI>-g<Generation>-<QA_SHA_12>`，向其 UUID 发送 ENV-BIND；新的 `ENV_ACK` 以 Work-State 不变的新 revision 连同 assigned UUID 写入并读回后才能开始。
5. assigned `PA-03` 执行会话在测试前后核对 Issue、Scope-Version、Artifact-Generation、Workflow-Baseline-SHA、BASE_SHA、detached HEAD=QA_SHA、`git merge-base --is-ancestor BASE_SHA QA_SHA` 和 clean 状态并独立验收。`PASS` 请求 `QA_PASSED`；`FAIL` 请求 `CHANGES_REQUESTED`。`CONDITIONAL_PASS` 必须先以精确 P2 finding IDs 请求一次保持 `REVIEW_READY` 的状态写入；用户显式接受风险时，再以同一 Scope-Version、Artifact-Generation、QA_SHA 和 finding IDs 请求第二次保持 `REVIEW_READY` 的风险接受写入。两次写入各自递增 revision、更换 token；两者均读回后才可重新签发 `PASS`。范围变化请求 `SCOPE_REAPPROVAL_REQUIRED`。
6. `PA-04` 仅在 Issue 全部坐标仍匹配时写入并读回 QA 结论或风险处置。请求 `CHANGES_REQUESTED` 或 `SCOPE_REAPPROVAL_REQUIRED` 前，必须先确认该 WI 没有 `IN_FLIGHT/UNKNOWN` grant，且当前代没有 target 处于 `MERGE_PENDING`。前者存在时按不可变 target 对账到 `CONSUMED` 或 `VOID`；后者存在时必须先取得用户对精确 PR/队列项的 `MERGE_QUEUE_EXIT` 单动作 grant，读回退队终态、PR 未合并与 head 未漂移，并将 target 写回 `PR_OPEN`。未收口前保持 `BLOCKED`。`CHANGES_REQUESTED` 回到原开发 worktree，从 Issue 持久化的最新分支 SHA 追加新 commit；新 handoff 建新 Artifact-Generation 和全新 QA worktree。`SCOPE_REAPPROVAL_REQUIRED` 回到产品讨论，撤销仍为 ACTIVE 的旧 grant，新 Scope-Version 从 generation 0 建立活动坐标。已经 MERGED 的缺陷改建新 WI。
7. 用户授权精确远端或环境动作时，`PA-04` 为每个原子动作创建绑定 `(WI, Scope-Version, Artifact-Generation, source QA_SHA, artifact SHA, canonical target identity, base policy/expected target OID, exact action)` 的不可变 ACTIVE grant；未授权的动作保持禁止。
8. `PA-04` 在每个代码/制品远端动作前核对 grant、artifact、branch head、已有 PR 的 head/base 和精确 CI，先把 grant CAS 为 `IN_FLIGHT` 并读回，再以显式 repository/PR/ref/environment 参数调用外部系统。`PR_CREATE` 的前置 target 绑定 repository、source head ref/OID、destination base ref/OID、Operation-ID 和“没有匹配 open PR”的 expected state；调用前按这些 canonical 坐标查重，成功后才把返回的 PR number/node ID/URL 与实际 head/base OID 写入回执。随后查询远端：动作成功或返回明确终态失败都写 `CONSUMED` 并保存结果；中断或结果不明写 `UNKNOWN`，恢复前不得重放；确认根本未执行才从 `UNKNOWN` 追加 `VOID`。旧 Operation-ID 到 `CONSUMED` 或 `VOID` 才算收口，失败或未执行后用户仍要求重试时必须重核 expected state，并创建新的 Grant-ID + Operation-ID。任何 SHA/base 漂移都停止并重新 handoff/QA/授权。当前仓库没有已验证的 `STRICT_BASE` 原子 head+base 机制，也没有已验证的 `QUEUE_POLICY` merge queue + merge-group required CI，故所有 merge 必须 `BLOCKED`；未来相应机制另行实现、验收并持久化启用证据后，才可入队并将对应 target 写成 `MERGE_PENDING`，读回 merged 状态与 merge commit OID 后才写 `MERGED`。退出该队列是另一个 `MERGE_QUEUE_EXIT` 原子动作，不能使用入队/merge grant；它依照同样的 `ACTIVE → IN_FLIGHT → CONSUMED|UNKNOWN|VOID` 生命周期，并以远端明确退队终态决定是否可把 Delivery-State 写回 `PR_OPEN`。
9. 合并后记录实际 merge SHA；tag/release/deploy 使用绑定该 merge SHA 的新 grant。适用的发布后 smoke 通过后才写入 `VERIFIED`。
10. 达到本次授权的最终 Delivery-State 后，`PA-01` 通知 `PA-05` 形成版本复盘。周期报告只有在用户另行确认并取得 Scheduled Task 创建回执后才自动触发；当前默认是“可选未启用”。

## 6. 最小交接字段

以下三类 bootstrap/schema envelope 使用各自章节的固定字段，不适用下面的普通交接清单：

- 第 4.1 节无状态 `[PA-TEST]/[PA-TEST-ACK]`，不含 WI、Issue 或状态坐标；
- 第 3.1.1 节 `[PA-ISSUE-CREATE]/[PA-ISSUE-CREATE-ACK]`，请求允许 `ISSUE=ABSENT`，但必须包含 canonical repository、WI、批准依据、完整初始 expected/target 坐标、idempotency key/policy 和查重动作；成功 ACK 回显创建或幂等复用路径，并返回 Issue URL/revision/token；
- 第 3.3 节只读 `[PA-ENV-BIND]/[PA-ENV-ACK]`，携带当前坐标与环境/session 绑定，不携带目标迁移坐标。

除此之外，任何角色交接都必须包含：

- 工单 ID，以及该 envelope 类型要求的 Scope-Version、Target-ID、Work-State、Delivery-State、Artifact-Generation、State-Revision 与 State-Write-Token；
- Issue 已持久化的 session mode、assigned session name/UUID 和 QA attempt（适用时）；
- GitHub Issue/PR URL；
- 该 envelope 类型要求的 Workflow-Baseline-SHA、BASE_SHA、HEAD_SHA、QA_SHA、Artifact-SHA，以及批准时间/依据、EXPECTED_START_SHA、分支、canonical target identity、base policy/Expected-Target-OID 与 Grant-ID（适用时）；
- 已批准范围和实际检查/变更对象；
- 已执行命令及精确结果；
- 未验证项、风险和阻塞；
- 下一责任会话与请求动作；
- 每个请求的唯一 `MESSAGE_ID`；响应或回执另使用自己的唯一 `MESSAGE_ID`，并包含 `ACK_OF` 与 `RESULT`。

`[PA-TRANSITION]` 请求必须提供完整 `EXPECTED_*` 与 `TARGET_*` 两组坐标，target revision=expected revision+1，且 `TARGET_STATE_WRITE_TOKEN=GENERATE_NEW_BY_PA04`。写入后的 `[PA-HANDOFF]` 与其 `[PA-ACK]` 只提供 Issue 已读回的当前坐标，不能为了满足清单再伪造一组 target。发布 grant envelope 还必须提供对应 action-specific 字段。

没有这些字段时，接收会话返回 `BLOCKED`，不通过猜测补齐上下文。

## 7. 本地 Alpha 共享运行时

本地 Alpha 的端口、数据库/卷、Docling/OCR sidecar 和后台进程是跨 worktree 共享资源，不因目录隔离而隔离。建立一个长期 `[RUNTIME] Local Alpha lock/ledger` 协调 Issue 作为唯一锁源；各 WI Issue 只引用它，不能各自声称获得锁。

- ledger 至少记录 `Lock-State=FREE|HELD|RECOVERY_REQUIRED`、Operation-ID、Holder-ID（WI 或 OPS）、PA-04 session UUID、当前/目标已发布 SHA、runtime worktree basename、process-root SHA-256 指纹、构建产物摘要、动作、开始时间、验证方式和恢复/释放回执。完整 canonical process root 只保留在私有 v2 process state 与本机会话回执中，不写入 GitHub Issue；恢复时现场重核其指纹。PA-04 按“读 FREE → 写 HELD+token → 读回 → 操作 → 按动作验证 → 写 FREE → 读回”执行；账本不可读、锁已占用或疑似 stale 时 fail closed，禁止 TTL 自动抢锁。动作失败或运行状态不明时写 `RECOVERY_REQUIRED` 并保持占用，只有恢复/回滚及其验证读回后才能释放。
- `PA-04-发布运维` 是唯一共享运行时写操作者。只读状态诊断可直接执行；用户明确授权既有版本 `up/stop/restart` 时创建 `OPS-YYYYMMDD-NN`，绑定当前已发布 SHA、精确动作及锁元数据，不要求 QA_SHA。`up/restart` 必须从专用、tracked-clean、HEAD 精确等于该已发布 SHA 的 runtime worktree 执行，不能从共享脏主目录构建；成功后运行 doctor。`stop/recovery` 同样是共享 runtime 写动作，必须从 ledger-bound、tracked-clean 且受信任的 runtime/tool worktree 执行，所加载脚本与 Compose 文件也必须来自该 worktree；原 project root/identity 不可用时进入 `RECOVERY_REQUIRED` 并取得用户对精确恢复动作的授权，不得临时从脏 main 或另一个未绑定 checkout 加载工具。`alpha:stack:stop` 的成功回执本身必须同时证明 Alpha 精确进程/端口已停止且两个固定 Compose project 均已 down，只有这份完整回执才构成 stopped postcondition；端点 `status` 仅用于诊断，不能证明 stopped。
- **首次初始化 ledger** 时尚无 `Current-Published-SHA` 或账本摘要，`PA-04` 必须同时取得明确的已发布版本依据、受管 Alpha **v2 process state** 的 `projectRoot + sourceRevision + buildDigest`、现场 PID/entrypoint、`state.projectRoot` 对应的 tracked-clean worktree且 HEAD=`sourceRevision`，以及 `alpha:web:status` 现场重算并等于 `buildDigest` 的构建摘要，才可把该 `sourceRevision/buildDigest` 和 process-root SHA-256 指纹写为初始账本坐标。**已有 ledger 的续接/认领**则要求上述 v2 state 与实际进程身份、账本 `Current-Published-SHA`、root 指纹和账本构建摘要逐项精确匹配；完整 canonical root 只留在私有 state/本机会话回执中。legacy state、任一字段缺失、未知进程或摘要不一致一律进入 `RECOVERY_REQUIRED`；必须先按账本/原进程身份取得用户对精确 stop/restart 的授权并完成恢复回执，不能只用 runtime worktree 的 clean HEAD 猜测正在运行的制品身份。疑似 stale 的 `HELD/RECOVERY_REQUIRED` 也不能由新会话自动接管：先记录旧 token/session、只读检查进程和端口，再取得针对恢复动作的用户授权，完成验证后才追加释放回执；不删除或改写历史锁记录。
- 升级到新代码、运行数据库迁移或改变持久数据契约不是 operations-only；必须绑定 `QA_PASSED` 的精确 QA_SHA 和 ACTIVE grant。
- 共享 `127.0.0.1:3444` 只运行当前已发布版本，不在 QA 前装载候选。候选浏览器/人工 QA 使用 WI 专属、临时端口/目录/数据库、合成数据且无真实 provider 的 ephemeral stack；缺少必要隔离 harness 时 QA 返回 BLOCKED。
- 开发/QA 会话不直接启动、停止、重启或升级共享 Alpha。已有其他 WI/OPS 占用、端口/进程身份不明、恢复失败或 doctor 异常时返回 `BLOCKED`，不得强杀、抢占或共用可写数据库。

## 8. Codex 能力依据

- [OpenAI Docs：Subagents 与 project-scoped custom agents](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- [OpenAI Docs：AGENTS.md 项目指令](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [OpenAI Docs：Codex developer commands](https://learn.chatgpt.com/docs/developer-commands)
