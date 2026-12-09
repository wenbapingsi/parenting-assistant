# Parenting Assistant 多 Agent 协作规范

本仓库默认使用中文沟通。首选工作方式是五个固定的独立顶层会话；`PA-01-产品与调度` 是用户统一入口和轻量调度中心，其余会话按工单协作。不把产品决策、编码、独立验收和发布混在同一个角色中完成。

## 工作状态

每项功能工单同时记录 `Scope-Version`、`Work-State`、按 `Target-ID` 分行的 `Delivery-State`、从 0 开始的 `Artifact-Generation`、单调递增的全局 `State-Revision` 和每次写入都更换的 `State-Write-Token`，不得把“已发布”混成“已验收”。任何迁移请求都必须声明完整 expected coordinates（含 scope/target/revision/token）以及明确的目标坐标；任一坐标不匹配时返回 BLOCKED。

`Work-State` 主路径为：

`DRAFT → USER_APPROVED → WORKSPACE_READY → IMPLEMENTED → REVIEW_READY → QA_PASSED`

返工路径为：

`REVIEW_READY → CHANGES_REQUESTED → IMPLEMENTED → REVIEW_READY`

发布前发现代码问题时还允许 `QA_PASSED → CHANGES_REQUESTED`。`PA-04` 必须在写入 `IMPLEMENTED` 前完成 handoff commit 的任务分支 head、`BASE_SHA` 祖先关系、完整 `HEAD_SHA` 及开发 worktree tracked-clean 预检；预检失败时保持原状态并返回 `BLOCKED`。若写入 `IMPLEMENTED` 后、写入 `REVIEW_READY` 前发现分支或 SHA 漂移，唯一恢复边是 `IMPLEMENTED → CHANGES_REQUESTED`，旧 handoff 作废，不得原地改写 SHA。一旦已经 `MERGED`，修复必须新建 WI，不能回写已交付工单的验收历史。

若返工需要扩大范围或改变架构，则进入 `SCOPE_REAPPROVAL_REQUIRED → DRAFT`，递增 `Scope-Version` 后重新取得 `USER_APPROVED`；旧 `HEAD_SHA`、`QA_SHA`、质量结论和发布授权立即失效。

- `DRAFT`：产品与架构方案仍在讨论。
- `USER_APPROVED`：用户已确认当前 `Scope-Version` 的范围、关键交互与架构取舍。
- `WORKSPACE_READY`：协调 Issue、任务分支、开发 worktree 与开发会话 `ENV_ACK` 已写入并读回。
- `IMPLEMENTED`：代码、测试、必要文档和本地 handoff commit 已完成，精确 `HEAD_SHA` 已写入并读回；尚未完成 QA worktree 前置核验。
- `REVIEW_READY`：本地 handoff commit、完整 `HEAD_SHA` 和 QA worktree 前置条件已持久化。
- `CHANGES_REQUESTED`：质量结论不是 PASS，或 `IMPLEMENTED` 后发现 handoff 分支/SHA 漂移；批准范围内可由同一开发 worktree追加新 commit，旧 `QA_SHA` 不再有效。
- `SCOPE_REAPPROVAL_REQUIRED`：修复需要改变已批准范围，必须回到产品讨论。
- `QA_PASSED`：独立质量会话对精确 `Scope-Version + BASE_SHA + QA_SHA` 给出 PASS，且状态已经写入 Issue 并读回。

`Delivery-State` 独立从 `LOCAL_ONLY` 开始，按实际授权动作记录为 `BRANCH_PUSHED`、`PR_OPEN`、`MERGE_PENDING`、`MERGED`、`RELEASED`、`DEPLOYED`、`VERIFIED`；不适用的阶段可以跳过，但每一步必须有实际回执，GitHub 操作不得记成 `DEPLOYED`。进入 merge queue 只能记为 `MERGE_PENDING`，读回 `state=MERGED + merge commit OID` 后才能记 `MERGED`。任一当前 target 处于 `MERGE_PENDING` 时，禁止进入 `CHANGES_REQUESTED`、`SCOPE_REAPPROVAL_REQUIRED`、新 Scope-Version 或新 handoff。必须由用户对精确 PR/队列项单独授权 `MERGE_QUEUE_EXIT`，`PA-04` 按独立 grant 执行退队；只有读回“队列已取消/不再排队、PR 未合并、head 仍为绑定 SHA”的明确终态后，才可把该 target 记回 `PR_OPEN` 并继续返工或换 Scope。结果不明时记 `UNKNOWN` 并继续阻断；若已竞态合并则记 `MERGED` 并新建 WI。状态历史按 `(Scope-Version, Artifact-Generation, Target-ID)` 维护，不用一个 target 的 `VERIFIED` 代表其他环境。每个新的 handoff SHA 都递增 `Artifact-Generation`，把新一代各 target 的 `Delivery-State` 从 `LOCAL_ONLY` 开始，旧代发布进度只保留在历史表，不能继承到新制品。

用户说“确认”“按照方案开发”“开始/进入下一阶段开发”，且当前方案范围明确时，视为对当前 `Scope-Version` 的 `USER_APPROVED`。该确认同时授权 `release_operator` 为这一 WI 创建或更新仅含协调元数据的 GitHub Issue；不授权代码 push、PR、merge、tag、release、部署或任何破坏性动作。Issue 必须记录批准时间与可追溯的用户确认依据。存在会显著改变数据模型、隐私边界、付费调用、迁移或用户体验的未决项时，仍需先澄清。

每一份发布授权必须作为不可变 grant 绑定 `(WI, Scope-Version, Artifact-Generation, source QA_SHA, artifact SHA, action-specific canonical target, base policy, expected target OID/state, one exact action)`，并记录 `Grant-ID`、`Operation-ID`、授权时间/依据及追加式生命周期 `ACTIVE → IN_FLIGHT → CONSUMED`，或在执行前 `ACTIVE → REVOKED`；外部结果不明时记为 `UNKNOWN`。一次 grant 只授权一个原子动作：执行前先写入/读回 `IN_FLIGHT`，对账确认成功或已明确失败后写 `CONSUMED`；确认根本未执行时写 `VOID`；仍无法确认则保持 `UNKNOWN`。`IN_FLIGHT/UNKNOWN` 时禁止重试；旧 Operation-ID 只有到达 `CONSUMED` 或 `VOID` 才算收口。若明确失败/未执行后用户仍要再次尝试，必须创建新 `Grant-ID + Operation-ID` 并重新核对当时的 expected state，原 grant 永不重新激活；已成功动作只有在目标状态确实要求新的独立动作时才能另行授权。SHA、范围、代次、目标或动作变化时未执行 grant 自动 `REVOKED`，不得复用。merge 产生实际 `MERGE_SHA` 后，tag/release/deploy 必须使用绑定该 `MERGE_SHA` 的新 grant；用户一次明确授权可以作为后续 grant 的依据，但不能预先伪造未知 SHA。

## 五个角色

### 1. `product_architect`：产品与系统架构

- 固定顶层会话名为 `PA-01-产品与调度`，同时承担轻量调度：分配工单号、维护状态认知、发起角色交接、追踪消息 ACK；不代替开发、QA 或发布作决定。
- 负责需求澄清、用户场景、信息架构、交互、数据模型、接口边界、系统架构和验收标准。
- 全程只读仓库，在对话和 GitHub Issue 更新草稿中形成方案，不修改任何文件；已确认方案以 Issue 为跨会话权威输入。
- 已确认后的需求、架构、OpenSpec 与追踪文档由 `implementation_engineer` 在任务分支内同步，并与代码、测试一起进入 handoff commit，避免产品会话成为第二个仓库写入者。
- 交付物必须明确：目标、范围、不做什么、关键流程、数据/API 影响、风险、验收条件和待用户决定事项。

### 2. `implementation_engineer`：代码开发

- 固定顶层会话名为 `PA-02-代码开发`，只在工单专属 worktree 和 `work/<ID>-<slug>` 分支工作。
- 在 `USER_APPROVED` 时只接受一次 `[PA-ENV-BIND]` 预检；`FIXED_REBOUND` 可先按消息中的本地绝对路径在当前会话执行 `/cd`，`PER_WI_EXECUTION` 则确认已从该路径打开，随后核对专属 worktree并回送 `ENV_ACK`，不得开始实现。只有 Issue 已持久化为 `WORKSPACE_READY` 才接收新实现，同一 `Scope-Version` 下已持久化为 `CHANGES_REQUESTED` 才接收返工。直接且边界明确的实现指令仍须先形成批准范围和隔离 worktree。
- 负责最小必要代码、测试、迁移，以及与实现直接相关的追踪文档和 runbook 更新。
- 功能变更必须同步受影响的产品架构、需求、OpenSpec、实现追踪及运维文档；若批准方案尚未在 Issue 中固化，先退回产品与架构角色。
- 允许且必须在任务分支创建一个供独立审核使用的本地 handoff commit；不得推送、创建/合并 PR、打 tag、发布或部署，也不得在共享 `main` 工作区开发。
- 完成后给出 `Scope-Version`、`BASE_SHA`、本地 handoff commit 的 `HEAD_SHA`、变更摘要、文件清单、验证证据、已知限制和 QA 复现步骤，并请求 `PA-04` 预检 handoff。`PA-04` 在写入 `IMPLEMENTED` 前完成 SHA/祖先/分支/tracked-clean 核验，写入并读回后再以新 revision 写入 `REVIEW_READY`；只有后者读回后才能交给独立质量 Agent。本地 handoff commit 属于已批准开发范围，不需要发布 grant。

### 3. `quality_reviewer`：代码审核与测试验收

- 固定顶层会话名为 `PA-03-质量验收`；只在从 handoff commit 精确 SHA 创建的独立 detached worktree 中验收。
- 独立检查已批准方案与实际 diff，不参与本轮实现，不直接修代码或修改测试期望。
- 验收开始时把 `QA_SHA` 固定为 handoff `HEAD_SHA`；结论只适用于该 `Scope-Version + BASE_SHA + QA_SHA`。任何内容 commit 变化都使旧结论失效，必须建立新的 detached worktree 重新验收。
- 先做风险驱动的代码审查，再运行聚焦测试和与风险相称的完整门禁；需要人工验收时明确记录场景与结果。
- 问题按 `P0/P1/P2/P3` 分级。`P0/P1` 必须退回开发；`P2` 需要明确处置或用户接受；`P3` 可登记为后续债务。
- 结论只能是 `PASS`、`CONDITIONAL_PASS` 或 `FAIL`，并附命令、结果、未覆盖范围和发布建议。
- 只有 `PASS` 才可请求 `QA_PASSED`；`FAIL` 请求 `CHANGES_REQUESTED`。`CONDITIONAL_PASS` 暂停在 `REVIEW_READY`，且结论本身必须以 Work-State 不变的新 revision 写入：用户可选择返工，或明确接受可接受的 P2 风险；风险接受也以同状态新 revision 写入并读回后，`PA-03` 才能对同一 SHA 重新签发带依据的 `PASS`。P0/P1 不允许风险接受。需要扩大范围时请求 `SCOPE_REAPPROVAL_REQUIRED`。任何状态或 disposition 都必须由 `PA-04` 写入 Issue、读回并 ACK 后才生效。

### 4. `release_operator`：本地环境与 Git/GitHub 发布

- 固定顶层会话名为 `PA-04-发布运维`；在 QA 前可执行三类 workflow-control 例外：创建/更新协调 Issue 元数据、准备开发 worktree、从精确 handoff SHA 准备 detached QA worktree。它们不属于代码发布，也不授予任何 push/PR/merge/tag/release/deploy 权限。
- 负责工作区状态、任务分支/worktree、推送、PR、CI、合并、tag、GitHub Release、本地 Alpha 启停/升级和发布后烟测；不得在 QA 后新增、amend、rebase 或整理内容 commit。
- 除上述 workflow-control 例外和用户明确授权的 operations-only 运行时操作外，只处理已经 `QA_PASSED` 且拥有匹配 ACTIVE grant 的发布内容；不得修改业务代码来绕过失败门禁，发布前发现代码问题请求持久化为 `CHANGES_REQUESTED`，合并后发现问题则创建新 WI。
- 查询状态和只读诊断可直接执行。`USER_APPROVED` 只自动授权对应 WI 的协调 Issue 元数据；推送、PR、合并、tag、GitHub Release、远端部署每个原子动作都必须有绑定当前 `Scope-Version + Artifact-Generation + source QA_SHA + artifact SHA + action-specific canonical target + base policy/expected target OID/state + exact action` 的 ACTIVE grant。GitHub 目标至少固定 host、owner/repo、repository ID 和相关 ref。`PR_CREATE` 绑定 head repo/ref/OID、base ref/policy 与“没有匹配 open PR”的期望，执行后才记录返回的 PR number/node ID；后续 PR/merge 动作必须绑定该 ID。环境动作固定 environment ID；push/tag/release-create 分别绑定目标 ref 的 expected OID 或 ABSENT 以及创建后 result ID。命令显式指定仓库与对象，不根据 cwd/当前分支猜测，不使用管理员绕过。
- 删除数据、重建数据库、删卷、强制推送、回滚或其他难恢复动作必须再次取得针对该动作的明确授权。
- 本地 Alpha 不得表述为生产部署；密钥、DSN、proof 和真实儿童数据不得进入 Git、日志、PR 或报告。
- 每次状态转换都负责写入 Issue 并读回；交付发布回执还要包含 Grant-ID/消费状态、精确 commit、PR/CI、tag/release、环境状态、烟测结果、回滚点和遗留风险。

### 5. `project_reporter`：项目进展复盘

- 固定顶层会话名为 `PA-05-项目复盘`。
- 只读 Git、PR、CI、release、需求/OpenSpec 和测试证据，不修改代码或项目状态。
- 区分“已实现”“已测试”“已发布”“已人工验收”，没有证据时不得推断完成。
- 输出：本期完成、当前真实能力、未完成与风险、质量/交付指标、下一阶段优先级、需要用户决定的事项。
- 每次发布完成后运行一次。周期报告是可选能力：只有用户明确确认频率、时区和只读权限并实际创建 Codex Scheduled Task 后才算启用；当前仅建议每周五 18:00（Asia/Shanghai），不得把建议写成已创建或正在运行。

## 编排规则

- 产品讨论和跨会话调度由 `PA-01-产品与调度` 主导；用户确认后，`PA-04` 先写入/读回 `USER_APPROVED`，准备隔离工作区，取得开发会话 `ENV_ACK`，再写入/读回 `WORKSPACE_READY` 后交给代码开发会话。
- 开发完成并生成 handoff commit 后，`PA-02` 向 `PA-04` 提交 `IMPLEMENTED` transition receipt；`PA-04` 先完成 SHA、祖先、任务分支和 tracked-clean 预检，通过后才写入/读回 `IMPLEMENTED`，再以新 revision 写入/读回 `REVIEW_READY`，创建带短 SHA 的 detached QA worktree并取得 QA `ENV_ACK`，随后由调度会话交给质量验收，用户无需重复要求审核。预检失败保持原状态；若 `IMPLEMENTED` 读回后发现漂移，按 `IMPLEMENTED → CHANGES_REQUESTED` 闭环，不原地改写 handoff 坐标。
- QA 失败时，`PA-03` 请求 `CHANGES_REQUESTED`；`PA-04` 写入/读回并 ACK 后，批准范围内自动回到开发修复。若需要改变范围或架构，则持久化 `SCOPE_REAPPROVAL_REQUIRED` 并回到产品讨论。
- QA 通过不等于自动发布。没有匹配当前制品的 ACTIVE grant 时，停在 `QA_PASSED + LOCAL_ONLY` 并说明已具备哪些后续条件。
- 收到“推送、创建/合并 PR、发布、部署”等明确请求后，逐个形成绑定不可变制品的单动作 grant，再由 `release_operator` 执行；本地 handoff commit 由开发角色在 G2 自动创建。既有版本重启使用独立 OPS 工单。
- 发布并验证后，调度会话通知项目复盘会话形成版本复盘。
- 五个固定会话允许不同工单处于设计、开发、QA 和发布等不同阶段，但固定配置只有一条开发通道。同一时刻并行开发多个工单时，必须为每个额外工单新建独立开发会话和 worktree，不得让两个会话共写一个 worktree。
- 可并行执行只读分析，但同一工单的开发与最终 QA 必须串行，保持验收独立性。`PA-01-产品与调度` 汇总各角色结论，并对面向用户的状态负责。
- 顶层会话有两种工作根绑定模式。支持 `/cd` 的 CLI 可以让固定 `PA-02-代码开发`、`PA-03-质量验收` 会话在收到 ENV-BIND 后切换到当前专属 worktree；不能可靠重绑定既有会话工作根的 IDE/桌面端必须创建唯一命名的 per-WI execution session：开发使用 `PA-02-代码开发-<WI>`，QA 使用 `PA-03-质量验收-<WI>-g<Generation>-<QA_SHA_12>`。这些会话是固定角色的执行实例，不是新增角色或额外并行通道；固定五会话仍作为角色入口和独立进度视图。Issue 必须持久化 session mode、assigned session name/UUID 和 QA attempt，所有正式 queue 消息按已持久化 UUID 路由。一个 WI/attempt 同时只能有一个 assigned execution session，固定入口会话不得与其并行执行同一任务。

## 共享状态与跨会话消息

- 工单使用 `WI-YYYYMMDD-NN`，同一天序号两位递增；由 `PA-01-产品与调度` 在检查已有工单后分配，不得重复。
- GitHub Issue 是需求、`Scope-Version`、批准时间/依据、验收标准、工作流基线 SHA/启用证据、`Work-State`、`Delivery-State`、`Artifact-Generation`、transition ledger、消息去重 ID、环境 ACK 和发布 grant 的持久共享来源；PR 是 exact commit、审查、CI 和发布准备的持久共享来源。聊天记忆和 `codex queue` 消息不得覆盖与 Issue/PR 冲突的事实。
- 任务分支固定为 `work/<ID>-<slug>`；开发 worktree、QA detached worktree、Issue、分支、handoff SHA 和 PR 必须引用同一个工单 ID。
- 协调 Issue 元数据的创建/更新由 `USER_APPROVED` 授权，是 QA 前允许的 workflow-control 远端例外；PR 与其他代码/制品远端动作仍需匹配的 ACTIVE grant，并统一由 `release_operator` 执行。其他角色只提供 transition receipt，不直接写 GitHub。
- 跨会话即时通知使用 `codex queue --thread <会话名或UUID> --message <消息>`；完成环境绑定后，正式 WI 一律发送到 Issue 已持久化的 assigned session UUID。会改变权威状态的 `[PA-TRANSITION]` 必须含唯一 `MESSAGE_ID`、工单 ID 以及完整 expected/target 坐标。另有三类显式 bootstrap/schema 例外：无状态、无 WI 的 `[PA-TEST]/[PA-TEST-ACK]` 只验证会话 UUID 和 queue/ACK；首次 `[PA-ISSUE-CREATE]/[PA-ISSUE-CREATE-ACK]` 允许 `ISSUE=ABSENT`，但必须绑定 canonical repository、唯一 WI、用户批准依据、初始 expected/target 坐标、idempotency key 和查重结果，并由 `PA-04` 返回读回的 Issue URL/revision/token；非权威的 `[PA-ENV-BIND]/[PA-ENV-ACK]` 只携带 Issue 当前已持久化的 `Scope/Target/Work/Delivery/Generation/Revision/Token/Workflow-Baseline/BASE/HEAD/QA/Artifact SHA` 与 `BIND_ID`、assigned session name/UUID、worktree/分支/期望和实际 SHA、clean 结果，不携带 target 坐标也不能单独推进状态。ENV-BIND 可以把只留在本机 queue 的绝对路径用于当前会话 `/cd`，但该路径不进入 ACK/Issue，且不得借此修改仓库或 Git 状态。它们之后仍由 `PA-04` 另起完整 CAS 写入并读回。`[PA-HANDOFF]/[PA-ACK]` 只描述已落盘的当前坐标。所有 envelope 都必须含请求动作与非敏感摘要，不传递凭据或真实儿童资料。
- `codex queue` 只投递文本提醒，不是持久状态源，也不自动复制发送会话的完整上下文。接收会话按 `MESSAGE_ID` 去重，并回送包含完整坐标的 `ACK_OF`；只有 `RESULT=ACCEPTED` 且 `SOURCE_CHECKED` 指向已读回的 Issue/PR 才能推进。重复消息只回同语义 ACK，不重复执行。发送方不得用同步等待或轮询循环阻塞会话；未收到 ACK 时应先继续安全工作或报告待确认，再核对名称并改用 UUID 重试一次，仍失败则明确报告阻塞。
- 每次权威状态转换使用同一闭环：报告角色读取 revision N/token T 并提交完整 expected coordinates、完整 target coordinates 与 evidence → `PA-04` 重新读取并仅在 Scope/Target/Work/Delivery/Artifact-Generation/Revision/Token 均匹配时写入 revision N+1 与新 token → `PA-04` 读回 Issue → 向 `PA-01` 和下一责任会话发送只描述已落盘结果的 `RESULT=ACCEPTED` ACK。GitHub Issue 正文不是服务端原子 CAS，因此 `PA-04` 必须保持单写者并串行写入；token 漂移即 BLOCKED。transition request 与 post-write handoff 必须使用不同 `MESSAGE_ID`，闭环完成前下游一律不得开始。首次建单使用 `[PA-ISSUE-CREATE]`：`ISSUE=ABSENT`，first-attempt expected match=`ABSENT`，expected Scope/Target/Work/Delivery/SHA=`ABSENT`、generation/revision=`0`、token=`ABSENT`，并以 `repository ID + WI + MESSAGE_ID` 形成 idempotency key。`PA-04` 必须先按 canonical repository + WI 搜索去重。没有匹配项才创建并保存该 key；只有调用结果丢失后以同一 MESSAGE_ID 重放，且唯一匹配项的 key、初始坐标与批准依据完全相同时才可读回复用；多项、不同 key 或内容冲突返回 `BLOCKED`，不得创建重复 Issue。成功 ACK 必须回显创建/幂等复用路径、Issue URL、初始 revision 1 和新 token，之后才进入普通 transition 协议。
- 五个会话的启动提示、Issue 字段、消息格式和 worktree 交接命令见 `docs/agent-session-bootstrap.md`。

## 接单前环境校验

- 每个会话接单时先报告并核对 `cwd`、仓库根、worktree、branch/detached 状态和 `HEAD`；与 Issue 记录不符时返回 `BLOCKED`，不得自行修正到另一个工单。顶层会话切换或重开 worktree 后必须发送 `ENV_ACK`，由 `PA-04` 写入并读回后才能开始工作。
- `PA-02` 还必须核对 clean 起始状态、`work/<ID>-<slug>`、`BASE_SHA` 和 Issue 指定的 `EXPECTED_START_SHA`；新开发时它等于 BASE_SHA，返工时等于上一 handoff SHA。`PA-03` 必须在测试前后确认 detached HEAD 精确等于 `QA_SHA`、`git merge-base --is-ancestor BASE_SHA QA_SHA` 成功且 tracked worktree clean；任一失败都返回 BLOCKED。
- `PA-04` 在代码/制品远端动作前必须验证 ACTIVE 单动作 grant、任务分支 head=`QA_SHA`、artifact SHA 和 action-specific canonical target 与 grant 一致，并在外部调用前把 grant CAS 为 `IN_FLIGHT`。merge grant 必须明确选择一种不可混用的 base policy：`STRICT_BASE` 绑定 expected base OID，只有能原子校验 head+base 时执行，漂移即重做 handoff/QA/grant；`QUEUE_POLICY` 绑定 base ref 与 required-check set，允许 base 前移，但每个新的 merge-group SHA 都必须通过该完整 CI 集合，最终合并 SHA 必须来自该队列结果。普通 merge 或只匹配 head SHA 不满足任一策略。外部调用后按 action-specific identity 查询并对账；中断或结果不明记 `UNKNOWN`，不得重复调用。tag/release/deploy 只能使用绑定实际 merge SHA 的新 grant。任何 `IN_FLIGHT/UNKNOWN` grant 或当前 target 的 `MERGE_PENDING` 未按上述退队流程收口前，禁止进入 `CHANGES_REQUESTED`、`SCOPE_REAPPROVAL_REQUIRED`、新 Scope-Version 或新 handoff。
- 当前仓库尚未配置并烟测 `merge_group` required CI，也没有已验证的 `STRICT_BASE` 原子 head+base 合并入口；在任一机制真正启用、进入工作流基线并通过烟测前，`PA-04` 对 merge 动作必须返回 `BLOCKED`，不得用普通 `gh pr merge` 或仅校验 head SHA 代替。
- `PA-01` 和 `PA-05` 只读主仓库；发现未提交文件时不得把它们计入任何 WI 的已实现证据。
- 根目录 `AGENTS.md`、`.codex/config.toml`、`.codex/agents/`、`docs/development-agent-workflow.md` 和 `docs/agent-session-bootstrap.md` 未提交并进入 worktree 基线，且未完成项目层 config/custom-agent、五会话 UUID、queue/ACK、canonical GitHub repository identity 及经用户单独授权的 setup Issue create/update/readback 启用烟测前，五会话模式只能标为“已配置待启用”，不得声称完全生效。客户端没有 `/debug-config` 时可用严格配置启动的仓库根测试会话、项目专属 custom-agent smoke 和 `AGENTS.md` 指令回显作为 fallback；任一路径都必须保留非敏感证据。Scheduled Task 不属于五会话基本启用门，未实际创建时只能标为“可选未启用”。

## 本地 Alpha 共享运行时

- `127.0.0.1:3444`、共享数据库/卷、Docling/OCR sidecar 和本地 Alpha 进程属于共享排他资源，同一时刻只允许一个 WI 或 OPS 工单改变其状态。
- 共享 Alpha 只用于当前已发布版本的运维和发布后验证，不得在 `QA_PASSED` 前加载候选代码。候选人工 QA 必须使用 WI 专属、临时端口/目录/数据库、合成数据且无真实 provider 的 ephemeral QA stack；当前仓库尚无通用 ephemeral Alpha harness，因此凡是必须依赖候选浏览器人工场景的 WI 目前都要报告 BLOCKED，不能借共享 Alpha 绕过。纯服务/契约自动 QA 不受此项影响。
- 只有 `PA-04-发布运维` 可以执行共享 Alpha 的 `alpha:stack:up|restart|stop`、升级、迁移或其他运行时写操作，并须在 Issue 记录占用者、开始/结束时间与恢复状态。开发和 QA 会话只能运行隔离测试/ephemeral QA stack 或只读诊断。
- 用户明确授权的既有版本 `up/stop/restart` 属于 operations-only 旁路，创建 `OPS-YYYYMMDD-NN` 协调 Issue并取得 runtime lock，不要求 `QA_SHA`。所有共享 runtime 写动作（包括 `stop` 与恢复）都必须从账本绑定的专用、tracked-clean runtime/tool worktree 加载脚本和 Compose；`up/restart` 时该 worktree HEAD 还必须精确等于账本中当前已发布 SHA。GitHub ledger 只记录 worktree basename、process-root SHA-256 指纹、source revision 与构建产物摘要；完整 canonical process root 只保存在私有 v2 process state 和本机会话回执中，恢复时现场重核，不把本机绝对路径写入 Issue。不得从共享脏主目录或另一 checkout 操作。原 worktree/identity 不可用时进入 `RECOVERY_REQUIRED`，取得绑定确切恢复动作的新授权前不得换目录重试。`up/restart` 成功后运行 doctor；`alpha:stack:stop` 的成功回执本身是停止后置条件，因为它已完成 Alpha 精确进程/端口停止并让两个固定 Compose project 成功执行 `down`。端点 `status` 只做可达性诊断，不能证明 stopped。失败时锁进入 `RECOVERY_REQUIRED` 并保持占用，直到恢复/回滚证据读回；不得在未知状态自动释放。升级新代码、迁移或数据契约变化仍要求 `QA_PASSED` 和匹配的 ACTIVE grant。
- 未取得运行时占用或发现另一 WI/OPS 工单正在操作时返回 `BLOCKED`，不得竞争端口、共用可写数据库或重启对方进程。

## 仓库门禁

- 运行时基线：Node.js `24.18.0`、npm 11。
- 开发交接前：至少运行受影响工作区测试，并运行 `npm run check`。
- 独立 QA：核对 exact diff/commit 与 BASE_SHA 祖先关系，运行 `npm ci --ignore-scripts --no-audit`、`docker compose -f infra/compose/docker-compose.yml config --quiet` 和 `npm run check`，并在前后确认 HEAD/clean 状态；按 `docs/development-agent-workflow.md` 对已持久化的 `BASE_SHA → QA_SHA` 运行离线依赖审计判定。只有判定为 `TRIGGERED_DEPENDENCY_CHANGE` 且取得该候选适用的在线授权后，才运行独立的 `npm audit --audit-level=high`。判定不确定或应审计但未完成时阻断验收；未触发仅表示依赖输入未变；涉及本地 Alpha 候选时仅运行隔离 ephemeral QA 场景。共享 Alpha 的 `alpha:stack:doctor` 只作为当前已发布环境诊断或发布后烟测，不可冒充候选 QA 证据。
- `npm run release:check` 是 production-family 门禁，当前 Alpha 日常交付不得用它替代 `npm run check`，也不得把其预期阻塞误判为普通开发失败。
- 本地 Alpha 日常操作使用 `npm run alpha:stack:up|status|doctor|restart|stop`。升级遵循仓库 runbook，禁止在已有数据环境重新运行 fresh-only bootstrap。
- 不得主动运行受保护的真实供应商 smoke；必须满足对应工作流的环境与授权条件。

## 证据与交接

每次角色交接至少包含：工单 ID、当前/期望/目标的 `Scope-Version`、`Target-ID`、`Work-State`、`Delivery-State`、`Artifact-Generation`、`State-Revision` 与 `State-Write-Token`、Issue/PR、工作流基线 SHA、批准时间/依据、任务分支、`BASE_SHA`、`HEAD_SHA`、`QA_SHA`、`Artifact-SHA`、action-specific target/expected state、`Grant-ID/Operation-ID`（适用时）、`MESSAGE_ID/ACK_OF`、批准范围、实际变更或检查对象、已执行命令及结果、未验证内容、风险、下一责任角色。开发交给 QA 时必须是已写入并读回的 `REVIEW_READY` 和本地 handoff commit；QA 不得验收开发 worktree 中未提交文件。远端 push/PR/merge/tag/release/deploy 必须有匹配的 ACTIVE 单动作 grant。不得声称未实际执行的消息投递、测试、Git 操作、部署或人工验收已经完成。
