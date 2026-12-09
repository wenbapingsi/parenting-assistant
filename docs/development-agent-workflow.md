# 多 Agent 产品开发与交付工作流

## 1. 目的

本项目采用“五个固定独立顶层会话 + 工单驱动协作”的方式，把产品决策、代码实现、独立验收、发布运维和进展复盘分开。`PA-01-产品与调度` 是用户入口和轻量调度中心；其他四个会话按同一个工单 ID、GitHub Issue/PR 和精确 commit 协作。目标是让用户可以分别查看各角色进展，同时让每次变更都有明确输入、责任人、证据和退出条件。

这套工作流改变的是开发协作方式，不改变 Parenting Assistant 的产品运行架构。

## 2. 角色与边界

| 固定会话           | 角色                      | 主要输入                        | 主要输出                              | 可以修改                              | 明确禁止                             |
| ------------------ | ------------------------- | ------------------------------- | ------------------------------------- | ------------------------------------- | ------------------------------------ |
| `PA-01-产品与调度` | `product_architect`       | 用户目标、现有产品与架构        | 可确认方案、验收条件、工单和交接      | 无（仓库全程只读）                    | 任何仓库文件、Git/GitHub 写入、部署  |
| `PA-02-代码开发`   | `implementation_engineer` | 已确认方案、任务 worktree       | 代码、测试、迁移、本地 handoff commit | 批准范围内的任务分支文件              | 推送、PR、合并、tag、发布、部署      |
| `PA-03-质量验收`   | `quality_reviewer`        | 已确认方案、精确 handoff SHA    | 审查与测试报告、门禁结论              | 无业务修改；测试可生成构建/临时产物   | 修代码、改断言、在开发 worktree 验收 |
| `PA-04-发布运维`   | `release_operator`        | 已确认工单或 QA 结果、用户授权  | 隔离工作区；Git/GitHub/环境发布回执   | 本地 worktree；经授权的远端和运行状态 | 修改业务代码、绕过 CI、擅自破坏数据  |
| `PA-05-项目复盘`   | `project_reporter`        | Git/PR/CI/release/测试/文档证据 | 周报或版本复盘                        | 无（只读总结）                        | 把计划或未验收能力写成已完成         |

同职责的项目级辅助 custom subagent 配置位于 `.codex/agents/`。固定顶层会话需要分别创建并使用[会话启动与协作手册](agent-session-bootstrap.md)中的启动提示；custom subagent 只向父会话返回草稿或证据，不得冒充固定会话、发起正式交接或推进状态，也不能代替顶层会话的独立进度视图。产品会话在确认前后都不写仓库：它形成结构化方案和 Issue 更新草稿，开发会话在任务分支中同步受影响的需求、架构、OpenSpec 和追踪文档，并让 QA 与实现一起验收。

自定义 Agent 会继承主会话的权限；“不修改代码”是角色职责边界，并不自动形成独立的只读沙箱。因此 QA 必须在从 handoff SHA 创建的独立 detached worktree 中验收，而不能读取开发 worktree 的未提交状态。

固定角色与物理会话分开记录。CLI 支持可靠 `/cd` 时，固定 `PA-02-代码开发` 与 `PA-03-质量验收` 会话可以在每次 ENV-BIND 后切换到专属 worktree；IDE/桌面端不能可靠重绑定既有会话工作根时，为当前 WI 创建 `PA-02-代码开发-<WI>`，并为每个 QA generation/SHA 创建 `PA-03-质量验收-<WI>-g<Generation>-<QA_SHA_12>`。这些 per-WI execution session 是固定角色的受绑定执行实例，不增加角色或并行写通道。Issue 必须保存 session mode、assigned name/UUID 与 QA attempt；绑定完成后所有正式消息按 UUID 投递，固定入口会话不得和 assigned execution session 同时处理同一 WI。

## 3. 标准流程

```text
需求提出
  ↓
product_architect：讨论并形成 DRAFT
  ↓ 用户确认
USER_APPROVED
  ↓ PA-04 写入/读回 Issue
release_operator：创建工单分支和开发 worktree；开发会话 ENV_ACK
  ↓
WORKSPACE_READY
  ↓
implementation_engineer：实现 + 自测 + 文档同步
  ↓ 本地 handoff commit；PA-04 预检分支/SHA/祖先/tracked-clean
IMPLEMENTED
  ↓ PA-04 写入/读回；再核对坐标
REVIEW_READY
  ↓ QA detached worktree + ENV_ACK
quality_reviewer：在独立 detached worktree 审核 + 自动/人工验收
  ├─ FAIL → CHANGES_REQUESTED → 开发修复
  │          └─ 需要改变范围 → SCOPE_REAPPROVAL_REQUIRED → DRAFT
  ├─ CONDITIONAL_PASS → 停在 REVIEW_READY，等待返工或显式 P2 风险接受
  └─ PASS
       ↓
     QA_PASSED
       ↓ 用户按不可变 QA_SHA 授权精确动作
     release_operator：逐项执行并记录 Delivery-State
       ↓ BRANCH_PUSHED / PR_OPEN / MERGE_PENDING / MERGED / RELEASED / DEPLOYED
     VERIFIED（仅在适用的发布后核验完成时）
       ↓
     project_reporter：版本复盘
```

任何角色都只请求状态迁移；只有 `PA-04-发布运维` 能更新协调 Issue。每项工单带 `Artifact-Generation`、单调递增的 `State-Revision` 和每次权威写入都更换的 `State-Write-Token`。`[PA-TRANSITION]` 必须同时声明 expected 与 target 的 `Scope-Version`、`Target-ID`、`Work-State`、该 target 的 `Delivery-State`、`Artifact-Generation`、`State-Revision`、write-token 策略以及 `Workflow-Baseline-SHA/BASE_SHA/HEAD_SHA/QA_SHA/ARTIFACT_SHA`；target revision 必须是 expected revision + 1，target token 写为 `GENERATE_NEW_BY_PA04`，实际新 token 只能由 `PA-04` 在写入时生成。`PA-04` 重新读取并仅在所有 expected 坐标匹配时写入 target 坐标与新 token，再读回并以新的 `MESSAGE_ID` 向调度与下一责任会话发送只描述落盘结果的 `RESULT=ACCEPTED` ACK。Issue 正文不是服务端原子 CAS，因此 PA-04 保持单写者、串行写入，任何 revision/token/坐标漂移都 BLOCKED。下游在这份 ACK 前不得开始。

启动和首次建单有两个不会与普通消息混用的显式例外。`[PA-TEST]/[PA-TEST-ACK]` 只携带 workflow baseline、TEST-ID、发送/接收会话名与 UUID、MESSAGE-ID/ACK-OF 和结果，不含 WI 或状态坐标，也不产生任何权威写入。首次建单使用 `[PA-ISSUE-CREATE]`，允许 `ISSUE=ABSENT`，但必须绑定 canonical GitHub repository identity、唯一 WI、批准时间/依据、批准范围摘要、`BASE_SHA/Workflow-Baseline-SHA` 和初始 expected/target 坐标；first-attempt expected match=`ABSENT`，expected `Scope/Work/Delivery/Target/SHA=ABSENT`、generation/revision=`0`、token=`ABSENT`，target 为 `USER_APPROVED/LOCAL_ONLY/local-only/generation 0/revision 1/GENERATE_NEW_BY_PA04`，并以 `repository ID + WI + MESSAGE_ID` 形成 idempotency key。`PA-04` 先按 repository + WI 查重：无匹配才创建并保存 key；仅在同一 MESSAGE_ID 重放且唯一匹配项的 key、批准依据和初始坐标完全一致时读回复用；多项、不同 key 或内容冲突时 BLOCKED。`[PA-ISSUE-CREATE-ACK]` 必须回显创建或幂等复用路径，并返回读回的 Issue URL/number、repository identity、initial revision/token 和完整当前坐标。此后所有变化才使用普通 transition 协议。开发完成且本地 handoff commit 可读取后会自动进入独立 QA，不需要用户再次说“请审核”。创建本地交接 commit 是开发门的一部分，不是远端发布动作；QA 通过后也不会自动 push、创建 PR 或合并。

发布授权不是可复用的笼统状态。每份 grant 只授权一个原子动作，并绑定 `(WI, Scope-Version, Artifact-Generation, source QA_SHA, artifact SHA, canonical target identity, base policy, expected target OID, exact action)`。生命周期追加为 `ACTIVE → IN_FLIGHT → CONSUMED`，执行前也可 `ACTIVE → REVOKED`；结果不明时从 `IN_FLIGHT` 追加 `UNKNOWN`。远端对账确认动作成功或已产生明确终态失败时，从 `IN_FLIGHT/UNKNOWN` 追加 `CONSUMED` 并记录结果；只有确认该动作根本未执行时，才从 `IN_FLIGHT/UNKNOWN` 追加 `VOID`。`IN_FLIGHT/UNKNOWN` 禁止重试、返工、Scope 切换或替代 grant，必须先按不可变坐标对账并收口；只有旧 Operation-ID 已进入 `CONSUMED` 或 `VOID` 后，才可在用户仍要求重试时重新核对 expected state，并创建全新的 Grant-ID + Operation-ID，原 grant 永不重新激活。范围、SHA、代次、目标或动作变化会使仍为 `ACTIVE` 的 grant 追加 `REVOKED`。merge 后的 tag/release/deploy 使用绑定实际 `MERGE_SHA` 的新 grant，不能让一个 grant 跨越未知制品边界。当前 target 为 `MERGE_PENDING` 时同样禁止返工、Scope 切换和新 handoff；退出队列必须使用用户另行授权的 `MERGE_QUEUE_EXIT` 单动作 grant，绑定精确 repository/PR/队列项、head OID、base policy 及 expected `MERGE_PENDING`。只有退队终态、PR 未合并和 head 未漂移全部读回后，才可将 Delivery-State 记回 `PR_OPEN`；未知结果继续阻断，已竞态合并则记 `MERGED` 并新建 WI。`Delivery-State` 与 `Work-State` 分开，并以 `(Scope-Version, Artifact-Generation, Target-ID)` 为历史主键，GitHub 操作不得写成 `DEPLOYED`。

固定五会话是一条开发流水线：可以让工单 A 处于 QA、工单 B 处于开发、工单 C 处于方案设计，但固定的 `PA-02-代码开发` 同一时刻只写一个 worktree。若必须同时开发两个工单，应额外创建按工单命名的开发会话和专属 worktree，完成后仍汇入同一个质量与发布门禁。

## 4. 如何和这套工作流沟通

以下说法会进入产品讨论：

- “我想增加一个……功能，先帮我设计。”
- “这个交互不合理，先看看怎么改。”
- “评估一下现有架构是否要调整。”

以下说法会确认当前明确方案并进入开发：

- “确认，按照这个方案开发。”
- “按照你的建议进入下一阶段。”
- “开始实现刚才确认的范围。”

以下说法只授权其字面对应的发布动作；`PA-04` 还必须为每个动作分别形成 grant，并绑定当前 `Scope-Version + Artifact-Generation + QA_SHA + artifact SHA + canonical target identity`，不能用于后续返工制品或另一个动作：

- “推送并创建 PR。”
- “CI 通过后合并主干并发布版本。”
- “重启本地 Alpha 服务并做烟测。”

“提交一次 Git”只要求开发会话形成或报告当前任务分支的本地 handoff commit，不授权 push、PR 或其他远端动作。

若一句话同时明确授权了开发与发布，仍必须先完成独立 QA，随后才执行发布。

## 5. 阶段门禁

### G1：方案确认

- 目标、范围与非目标明确。
- 核心交互、数据与 API 影响明确。
- 隐私、付费外部调用、迁移与兼容风险有结论。
- 验收标准可执行。
- 为批准范围分配递增的 `Scope-Version`，记录用户批准时间与依据。范围发生变化时创建新版本并重新确认，旧版本不得继续作为开发输入。
- 用户确认当前 `Scope-Version` 时，同时授权发布运维会话创建或更新该 WI 的协调 Issue 元数据；不因此授权代码 push、PR、merge、tag、release 或部署。
- 首次协调 Issue 以 `USER_APPROVED / Delivery-State LOCAL_ONLY / Artifact-Generation 0 / State-Revision 1` 创建；`PA-04` 读回后才能准备工作区。开发会话可在 `USER_APPROVED` 下仅接收 `[PA-ENV-BIND]`，切换/重开目标 worktree并回送 `ENV_ACK`，但不能实现；ACK 写入并读回后才可持久化 `WORKSPACE_READY` 并发送正式开发 handoff。

### G2：开发交接

- 已实现批准范围，没有隐式扩展。
- 行为变化有测试，必要文档已经同步。
- 至少通过受影响工作区的聚焦测试和 `npm run check`。
- 开发 Agent 明确记录未验证项，不把自测称为独立验收。
- 在 `work/<ID>-<slug>` 分支创建本地 handoff commit，报告 `Scope-Version`、`BASE_SHA` 和精确 `HEAD_SHA`；不得为交接而推送远端。
- `PA-02` 只提交 `IMPLEMENTED` transition receipt；`PA-04` 先以不写状态的预检确认：完整 handoff SHA 可读、任务分支 head 精确等于该 SHA、`BASE_SHA` 是其祖先、开发 worktree tracked-clean，且 Issue 仍匹配 receipt 的 expected coordinates。预检不通过就保持 `WORKSPACE_READY` 或 `CHANGES_REQUESTED` 并返回 `BLOCKED`。通过后才为新 handoff 递增 `Artifact-Generation`、把该代 `Delivery-State` 设为 `LOCAL_ONLY`，并把 handoff SHA 写入/读回为 `IMPLEMENTED`；紧接着重读分支与 SHA，再以新 revision 写入/读回 `REVIEW_READY`。若此时发现漂移，必须 CAS 为 `IMPLEMENTED → CHANGES_REQUESTED`、作废该 handoff，不得原地替换 SHA。只有 `REVIEW_READY` 读回后才创建 `WI-...-qa-<short-sha>` detached worktree并等待 QA 会话 `ENV_ACK`。

### G3：独立 QA

- 把 `QA_SHA` 固定为 handoff `HEAD_SHA`，从该 SHA 创建独立 detached worktree，审核 `Scope-Version + Artifact-Generation + Workflow-Baseline-SHA + BASE_SHA + QA_SHA` 的一致性；禁止在开发 worktree 验收未提交文件。
- 测试前后确认 `HEAD == QA_SHA`、`git merge-base --is-ancestor BASE_SHA QA_SHA` 成功并记录 `git status --short`，保证审核者没有修改受版本控制的源文件。
- 复现 CI 关键门禁，包括 `npm ci --ignore-scripts --no-audit`、Compose 配置检查、`npm run check` 和下述依赖审计判定。
- 涉及本地 Alpha 候选时，只在 WI 专属临时端口/目录/数据库、合成数据且无真实 provider 的 ephemeral QA stack 中运行人工场景；共享 `127.0.0.1:3444` 不加载未通过 QA 的候选。当前仓库尚无通用 ephemeral Alpha harness，因此必须依赖候选浏览器人工场景的 WI 当前返回 BLOCKED；纯服务/契约自动 QA 不受此项影响。
- 只有 `PASS` 可请求 `QA_PASSED`；`FAIL` 请求 `CHANGES_REQUESTED`。`CONDITIONAL_PASS` 先作为一次保持 `REVIEW_READY` 的状态写入，绑定精确 `Scope-Version + Artifact-Generation + QA_SHA + P2 finding IDs` 并递增 revision/更换 token。若用户选择接受风险，接受依据必须作为第二次保持 `REVIEW_READY` 的独立状态写入，绑定同一组坐标和 finding IDs，再次递增 revision/更换 token；完成这两个持久化步骤后，`PA-03` 才可对同一 SHA 重新签发带风险依据的 `PASS`。用户选择返工则请求 `CHANGES_REQUESTED`；P0/P1 不允许风险接受。扩大范围则请求 `SCOPE_REAPPROVAL_REQUIRED`。所有请求由 `PA-04` 写入并读回后才生效。
- 真实模型、OCR、知识检索等质量必须与纯可达性检查分开描述。

#### 依赖审计判定

CI 对 PR 比较事件的 `pull_request.base.sha → github.sha`，其中 `github.sha` 是 verify 实际 checkout 和测试的合成合并提交。该提交必须有且仅有两个父提交，并按顺序精确匹配事件 base SHA 与 PR head SHA，三个对象均须可读。对 main push，CI 比较事件 `before → after`，要求 `after` 等于 checkout 的 `github.sha`，也允许对象可读的 force push。首推、删除、缺失或陈旧的对象以及身份不一致均阻断。独立 QA 从 Issue 读取 `BASE_SHA → QA_SHA`，在 detached QA worktree 验证受审脚本并将其已审 SHA-256 设为 `CLASSIFIER_SHA256` 后，运行：

```sh
test "$(git rev-parse HEAD)" = "$QA_SHA" &&
  test "$(shasum -a 256 scripts/dependency-audit-trigger.mjs | cut -d ' ' -f 1)" = "$CLASSIFIER_SHA256" &&
  node scripts/dependency-audit-trigger.mjs "$BASE_SHA" "$QA_SHA" "$CLASSIFIER_SHA256"
```

先审查判定器和工作流的完整 diff，再使用已核验工作流中的摘要。判定器仅读 Git commit、tree 和 blob，禁用对象替换及惰性网络获取。它比较 npm manifest 解析字段、workspace 构成、受版本控制的 npm 配置及锁文件语义。无法可靠解释的 workspace 模式或配置格式会阻断。

首次启用仅允许事件 base 精确等于 `96779691d4c63368dbd24d99664076da567e8049` 且其树中没有判定器。verify 从候选 Git 树提取普通文件 blob，核验协议、语法、受审 `BOOTSTRAP_DETECTOR_SHA256` 和 checkout 字节，并先用同一候选做自比较，确认输出为未触发。合成回归另外核验触发和阻断行为以及 verify 接线。首启依赖现有代码审查和独立 QA。

后续 CI 从事件 base 的 Git 对象提取并执行判定器。BASE 判定器核对自身来源和候选控制文件，检测到判定器或 CI 工作流变更时返回 `CONTROL_CHANGE_BLOCKED`，由现有代码审查和独立 QA 处置。无法核实对象、判定器协议或依赖输入时返回 `INDETERMINATE_BLOCKED`。首启及常规判定均无需仓库变量或逐候选批准。

托管抗篡改能力记录为 `UNVERIFIED_HOSTED_PROTECTION`。候选之外的必需工作流、规则集或分支保护仍待验证。该能力边界独立于本工单的正常离线门禁。

- `TRIGGERED_DEPENDENCY_CHANGE` 要求独立运行 `npm audit --audit-level=high`。正式 CI 在 verify 的同一精确 checkout 中运行审计及其余测试，审计失败直接使 verify 失败。独立 QA 取得适用于该精确候选的在线授权后才执行，并记录授权和结果。需要审计但未能执行或通过时，门禁仍未满足。
- `NOT_TRIGGERED_DEPENDENCY_UNCHANGED` 仅记录指定 SHA 对的依赖输入未变。审计结果填 `N/A`。
- `INDETERMINATE_BLOCKED` 阻断门禁。补齐精确 Git 对象或修复输入后重跑离线判定。

回执记录两个完整 SHA、判定器来源和摘要、判定输出及退出码、在线授权依据和在线审计实际结果（适用时）。自动 npm 安装、更新和裁剪统一显式传 `--no-audit`。镜像构建继续排除 `.npmrc`。

### G4：发布与验证

- 用户授权必须逐项形成 ACTIVE 单动作 grant，绑定 `WI + Scope-Version + Artifact-Generation + source QA_SHA + artifact SHA + canonical target identity + base policy/expected target OID + exact action`。GitHub 目标至少含 host、owner/repo、repository ID 和 ref；已有 PR 的动作绑定明确 PR number/head/base，环境动作绑定 environment ID。`PR_CREATE` 是唯一例外：创建前不存在 PR number，grant 改为绑定 source head ref/OID、destination base ref/OID、Operation-ID，以及“该 repository/head/base 组合不存在匹配 open PR”的 expected state；执行前必须按这组 canonical 坐标查重。成功回执必须补记返回的 PR number/node ID/URL 及实际 head/base OID，之后的 PR 动作只能使用这组已持久化身份。执行前 CAS 为 `IN_FLIGHT`；成功或明确终态失败均记 `CONSUMED`，结果不明记 `UNKNOWN` 并禁止重放，确认根本未执行才记 `VOID`。失败或未执行后用户仍要求重试时，必须重新核对 expected state 并创建新的 Grant-ID + Operation-ID，同一 grant 不得重新激活。任何坐标变化都使仍为 `ACTIVE` 的未执行 grant 失效。
- 发布分支 head 必须仍等于 `QA_SHA`；PR 创建后与合并前都重新读取 `headRefOid == QA_SHA` 和目标 base SHA。head 漂移一律停止并形成新 handoff/QA/grant；base 漂移在 `STRICT_BASE` 下同样停止，在 `QUEUE_POLICY` 下则必须生成新的 merge-group SHA 并重新通过完整 required CI，不能复用旧 merge-group 结果。
- CI 通过后才能合并。merge grant 必须选择一种 base policy：`STRICT_BASE` 固定 expected base OID，并要求原子校验 head+base；`QUEUE_POLICY` 固定 base ref 与 required-check set，允许 base 前移，但每个新 merge-group SHA 都必须通过完整 required CI。两种策略不能混用；普通 merge 或仅匹配 head SHA 都不能满足门禁。当前仓库尚无已经验证可执行的 `STRICT_BASE` 原子 head+base CAS，也没有已经验证的 `QUEUE_POLICY` merge queue + merge-group required CI 机制，因此当前所有 merge grant 与 merge 动作必须返回 `BLOCKED`；只有相应机制另行实现、独立验收并把启用证据持久化后才能解除。合并后记录队列/原子操作产生的实际 merge SHA 与精确 CI 证据，tag/release/deploy 使用绑定该 merge SHA 的新 grant。所有 GitHub 命令显式指定 repository 与 PR/ref，禁止 cwd/当前分支推断或管理员绕过。
- 未来启用 `QUEUE_POLICY` 后，一旦某 target 已写为 `MERGE_PENDING`，它就是返工与 Scope 切换的独立阻塞条件，不因入队 grant 已 `CONSUMED` 而消失。用户需另行授权 `MERGE_QUEUE_EXIT`，grant 必须绑定 repository ID、PR number/node ID、队列项标识、head OID、base policy 和 expected `MERGE_PENDING`。`PA-04` 按常规生命周期写入 `IN_FLIGHT`后退队；只有读回队列已取消/不再排队、PR 仍未合并且 head OID 未漂移，才能将 grant 记 `CONSUMED`、Delivery-State 记回 `PR_OPEN`。远端结果不明记 `UNKNOWN` 并继续禁止返工/换 Scope；若已竞态合并，则记 `MERGED` 并用新 WI 修复。
- 发布后记录 smoke、环境状态、回滚点和遗留风险。
- 任何删除、重建、强推或难恢复回滚都需要单独确认。
- 纯运维旁路：只读状态诊断可直接执行；用户明确要求既有版本 `up/stop/restart` 时创建 `OPS-YYYYMMDD-NN`，绑定当前已发布 SHA、精确动作和 runtime lock，不需要 `QA_SHA`。`up/restart` 只能在专用、tracked-clean 且 HEAD 等于账本已发布 SHA 的 runtime worktree 中构建/执行，并记录 worktree basename、构建产物摘要和实际 process root；成功后运行 doctor。`stop/recovery` 同样属于共享 runtime 写动作，必须从 ledger-bound、tracked-clean 且受信任的 runtime/tool worktree 执行，加载的脚本与 Compose 文件也必须来自该 worktree；原 project root/identity 不可用时进入 `RECOVERY_REQUIRED` 并取得用户对精确恢复动作的授权，不得临时从脏 main 或另一个未绑定 checkout 加载工具。`alpha:stack:stop` 的成功回执本身必须同时证明 Alpha 精确进程/端口已停止且两个固定 Compose project 均已 down，只有这份完整回执才构成 stopped postcondition；端点 `status` 仅用于诊断，不能证明 stopped。失败时锁进入 `RECOVERY_REQUIRED` 并保持占用，直到恢复/回滚读回；不能自动释放。升级新代码、执行迁移或改变持久数据契约仍必须绑定已通过的 `QA_SHA` 和 ACTIVE grant。
- runtime ledger **首次初始化**时尚无 `Current-Published-SHA` 或账本摘要，必须同时具备明确的已发布版本依据、受管 Alpha **v2 process state** 的 `projectRoot + sourceRevision + buildDigest`、现场 PID/entrypoint、`state.projectRoot` 对应的 tracked-clean worktree 且 HEAD=`sourceRevision`，以及 `alpha:web:status` 现场重新计算并等于 `buildDigest` 的构建摘要，才可把该 `sourceRevision/buildDigest` 写为初始账本坐标。**已有 ledger 的续接/认领**则要求上述 v2 状态与实际进程身份、账本 `Current-Published-SHA`、process-root SHA-256 指纹和账本构建摘要逐项精确匹配。GitHub ledger 只保存 worktree basename、root 指纹和制品坐标；完整 canonical `projectRoot` 只留在私有 v2 state/本机会话回执中，并在恢复时现场重核。legacy state、缺少任一字段、未知进程或摘要不一致一律进入 `RECOVERY_REQUIRED`；先按账本/原进程身份取得用户对精确 stop/restart 的授权并完成恢复，不能只凭 runtime worktree 的 clean HEAD 猜测当前制品身份。

## 6. 当前仓库命令基线

开发与 QA 使用 Node.js `24.18.0` 和 npm 11。

```bash
# 完整开发/Alpha 门禁
npm run check

# OpenSpec 严格校验
npm run openspec:validate

# 本地 Alpha 运维
npm run alpha:stack:up
npm run alpha:stack:status
npm run alpha:stack:doctor
npm run alpha:stack:restart
npm run alpha:stack:stop
```

`npm run release:check` 属于 production-family 门禁，当前会受儿科 golden dataset 等生产条件约束；Alpha 日常开发与交付以 `npm run check` 为基础，不通过弱化门禁来追求表面绿灯。

## 7. 项目周期报告

建议采用两个触发点：

1. 每次版本发布并完成烟测后，立即由 `project_reporter` 输出版本复盘。
2. 每周五 18:00（Asia/Shanghai）运行一次周期报告；若本周无变化，也要明确报告“无可验证变化”以及阻塞项。

当前仓库只定义了报告内容和推荐时间，**没有创建 Scheduled Task**。周期报告属于可选未启用能力，不影响五会话基本流程；只有用户明确确认频率、时区、目标项目和只读权限，并取得实际 task ID/状态回执后，才能标为“已启用”。未创建时仍可由用户或 `PA-01` 在发布后手工通知 `PA-05` 生成一次复盘。

推荐的 Scheduled Task 提示词：

> 只读检查 parenting-assistant 项目自上次报告或最近 release/tag 以来的 Git、PR、CI、release、需求/OpenSpec 和测试证据。用中文输出：报告范围与证据、本期完成、当前真实可用能力、质量与交付状态、未完成/风险/技术债、指标变化、下一阶段三个优先项、需要用户决定的事项。严格区分已设计、已实现、已测试、已发布和已人工验收，不修改任何文件或项目状态，不包含真实儿童资料或凭据。

若用户选择启用，周期触发由 Codex 的 Scheduled Task 承担；Agent 配置只定义“如何总结”，不会自动创建或启动任务。创建任务时选择本项目，并将时区设为 `Asia/Shanghai`。为避免无人值守任务产生意外变更，首版只读本地仓库，不执行 `git fetch`；若以后需要实时 PR/CI 信息，再单独配置 GitHub 连接与最小权限。

## 8. 共享状态与消息

- 每项工作以 `WI-YYYYMMDD-NN` 标识，并在标题、Issue、分支、worktree、commit、PR、QA 和发布回执中保持一致。每次批准范围还拥有递增 `Scope-Version`。
- GitHub Issue 保存批准范围与时间依据、非目标、验收标准、工作流基线 SHA/启用证据、`BASE_SHA/HEAD_SHA/QA_SHA/ARTIFACT_SHA`、`Work-State/Delivery-State/Artifact-Generation/Target-ID/State-Revision/State-Write-Token`、transition ledger、环境 ACK、发布 grant 和最后处理的消息 ID；PR 保存提交、审查与 CI。Delivery-State 历史按 `(Scope-Version, Artifact-Generation, Target-ID)` 记录，进入 merge queue 只记 `MERGE_PENDING`，读回 merge commit OID 后才记 `MERGED`。协调 Issue 全生命周期更新是 `PA-04` 的 workflow-control 例外，其他代码/制品远端写操作仍需 ACTIVE grant。
- 每次状态转换都执行“报告者按 revision N 提交带完整 expected/target coordinates 的 `[PA-TRANSITION]` → PA-04 重新读取并对 expected/target `Scope-Version + Target-ID + Work-State + Delivery-State + Artifact-Generation + State-Revision + State-Write-Token + Workflow-Baseline-SHA + BASE_SHA + HEAD_SHA + QA_SHA + ARTIFACT_SHA` 做 CAS → 写入 N+1 和新 token → PA-04 读回 → 以不同 MESSAGE_ID 向调度和下游发送只描述新坐标的 ACCEPTED `[PA-HANDOFF]`”；闭环前不得推进。首次建单改用允许 `ISSUE=ABSENT` 的 `[PA-ISSUE-CREATE]` 专用协议，按 canonical repository + WI 查重并在 ACK 中返回读回的 URL/revision/token；它不是缺字段的普通 transition。
- `codex queue` 只用于向另一个已存在的会话异步投递文本通知。它不保证自动恢复或唤醒目标 Agent，不共享完整聊天历史，也不能替代 Issue/PR。完成 ENV 绑定后，正式 WI 消息只发给 Issue 中的 assigned session UUID。会改变权威状态的 transition 消息携带完整 `EXPECTED_*` 与 `TARGET_*` 坐标和目标 token 生成策略；post-write handoff 只携带 Issue 已落盘的当前坐标。`PA-TEST/PA-TEST-ACK` 是无状态启用测试例外，`PA-ISSUE-CREATE/PA-ISSUE-CREATE-ACK` 是尚无 Issue URL 的初始持久化例外，`PA-ENV-BIND/PA-ENV-ACK` 是非权威环境 schema 例外；ENV-BIND 可以把本机绝对 worktree 路径仅用于固定会话 `/cd`，该路径不得进入 ACK/Issue，且不能借此修改仓库、Git 或 Work-State。各类 envelope 只能使用手册定义的固定字段与动作。接收者按 ID 去重并回送完整 `ACK_OF`；只有需要权威来源的消息在 `RESULT=ACCEPTED` 且已读回 Issue/PR 后才能推进，PA-TEST 成功仅证明 queue 路径。发送者不得同步等待或循环轮询 ACK。外部发布动作的 crash recovery 不依赖 queue ACK，而依赖 grant 的 `IN_FLIGHT/UNKNOWN` 和远端对账回执。
- 会话固定名称、可复制启动提示、Issue 模板、分支/worktree 命令、消息 envelope 和投递失败处理见[五会话启动与协作手册](agent-session-bootstrap.md)。

## 9. 工作区与共享运行时

- 每个会话接单前都核对 cwd、仓库根、worktree、branch/detached 状态和 HEAD；切换/重开 worktree后回送带 `BIND_ID`、assigned session name/UUID 和所见状态 revision 的 `ENV_ACK`，由 `PA-04` 写入并读回；不符合 Issue 记录时返回 `BLOCKED`。新开发预期 HEAD=BASE_SHA；返工预期 HEAD=Issue 当前持久化的最新任务分支 SHA。
- 五会话工作流配置必须已经提交并进入新 worktree 的基线，并通过 project config、custom-agent、五会话 UUID、queue/ACK、canonical GitHub repository identity 和经用户授权的 setup Issue create/update/readback 启用烟测；否则只能称为“已配置待启用”。客户端没有 `/debug-config` 时，严格配置启动的仓库根测试会话、项目专属 custom-agent smoke 和 `AGENTS.md` 指令回显共同构成 fallback。固定入口和当前 assigned execution session 应 pin/保留；尚有未 push、未 merge 的开发 worktree 时不得 archive/delete 唯一保存该任务上下文的会话。
- 共享本地 Alpha 只运行当前已发布版本；候选人工 QA 使用 WI 专属 ephemeral stack，不能在 QA 前占用或升级共享 3444。既有版本 operations-only 使用 `OPS-YYYYMMDD-NN` 与排他 runtime lock；up/restart 只能从固定已发布 SHA 的 clean runtime worktree 执行，stop/recovery 也只能从 ledger-bound、tracked-clean、受信任的 runtime/tool worktree 执行。

## 10. 失败与回退

- 产品问题或范围变化：先确认该 WI 没有 `IN_FLIGHT/UNKNOWN` grant 且当前代所有 target 都不是 `MERGE_PENDING`。存在 `IN_FLIGHT/UNKNOWN` 时必须按其不可变坐标对账并收口到 `CONSUMED` 或 `VOID`；存在 `MERGE_PENDING` 时必须取得 `MERGE_QUEUE_EXIT` 单动作授权，读回退队终态、PR 未合并与 head 未漂移，并将 target 写回 `PR_OPEN`。在此之前不得持久化 `SCOPE_REAPPROVAL_REQUIRED` 或切换 Scope。随后撤销仍为 ACTIVE 的 grant，持久化 `SCOPE_REAPPROVAL_REQUIRED`，递增 Scope-Version 后建立新的活动坐标和 Artifact-Generation 0，再回到 `DRAFT`；历史 Scope/HEAD/QA/Delivery ledger 永不覆盖。新版本 `USER_APPROVED` 前不开发。
- 实现或回归问题：先确认该 WI 没有 `IN_FLIGHT/UNKNOWN` grant 且当前代所有 target 都不是 `MERGE_PENDING`；任一条件不满足时返工保持 `BLOCKED`。`IN_FLIGHT/UNKNOWN` 按不可变坐标对账并收口到 `CONSUMED` 或 `VOID`；`MERGE_PENDING` 则按上述独立退队授权与终态确认流程收口。合并前才可持久化 `CHANGES_REQUESTED`，由开发从 Issue 指定的最新任务分支 SHA 追加新 commit；新 handoff 递增 Artifact-Generation、从 `LOCAL_ONLY` 重新交付并重新验收，旧 QA 和仍为 ACTIVE 的 grant追加 `REVOKED`，历史记录不覆盖。已经 `MERGED` 的缺陷创建新 WI。
- `IMPLEMENTED` 前置核验失败：不写入 `IMPLEMENTED`，保持原 `WORKSPACE_READY` 或 `CHANGES_REQUESTED`，把精确不匹配坐标返回开发会话。若已读回 `IMPLEMENTED` 后才发现分支/SHA 漂移，`PA-04` 以新 revision 写入并读回 `IMPLEMENTED → CHANGES_REQUESTED`，该 Artifact-Generation 保留为失效历史，不原地替换 HEAD/Artifact SHA；下一 handoff 使用新代次。
- 消息没有 ACK：先核对精确会话名，再改用会话 UUID 重试一次；不得因 `codex queue` 命令返回成功就推进状态。
- CI/发布问题：发布 Agent 保留现场并报告；属于代码问题则退回开发，属于环境问题则按 runbook 处理。
- 需要扩大范围、修改隐私边界、产生付费调用或执行破坏性操作：暂停并请求用户决定。
- 没有证据的步骤始终标为“未验证”，不得为了推进状态而推断成功。
