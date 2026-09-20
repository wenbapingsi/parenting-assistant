> P1.3/P1.4 implementation checkpoint (2026-08-20): migration `0008`, bounded service-wide
> publisher/reconciliation, explicit retained-job semantics, audited three-phase queue
> repair, cancellable PostgreSQL transactions, and bounded delivery finalization now
> extend the P1.1 deterministic Mock path. The separate development-only P1.3 composition now
> adds signed HTTP → PostgreSQL → Redis/BullMQ → conversation/delivery workers → loopback sink,
> API/worker `SIGKILL` and restart, duplicate suppression, accepted-without-ack
> `send_uncertain` persistence/no-resend, and bounded child-log disclosure scanning. PR #4 CI
> [run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811)
> passed commit `48242e8` with PostgreSQL/Redis services: 53 test files, 541 tests, 0
> skips. Runtime recovery 8, persistent loop 1, outbox repair 1, PG cancellation 1, and
> queue live 1 all executed, but that older run does not contain the new P1.3 full-process file.
> P1.4 now adds migration `0009` body-free rejection aggregates, commit-before-401/409 behavior,
> Redis-independent API webhook/readiness, and an API-only 5-warmup/25-sample nearest-rank ACK p95
> assertion below 1000ms. The P1.3/P1.4 implementation is complete while its PostgreSQL/Redis CI
> execution remains pending; tasks 5.2 and 5.8 stay unchecked until the full repository gate records
> the new live scenarios at 0 skips. This ACK assertion does not complete task 15.4.
> Tasks also remain unchecked when their full wording still requires production composition,
> provider approval, official WeChat/status lookup, network-partition recovery, or expert review.

## 1. P0 外部能力与发布门槛确认（wechat-conversation, privacy-operations, safety-triage）

- [ ] 1.1 盘点可用的官方微信账号/应用权限，记录入站类型、异步回复、主动窗口、媒体和回执能力，并形成 `docs/adr/wechat-adapter-selection.md`
- [ ] 1.2 使用合成内容完成候选微信官方接入的最小回调与回复实验，记录限制、失败码和是否满足一对一家庭会话
- [ ] 1.3 建立生成、嵌入、成熟云 ASR、成熟云 OCR 和权威网络检索提供者矩阵，记录区域、数据保留、超时、结构化输出和费用配置，不接入真实家庭数据；ASR/OCR 不得采用自研识别引擎
- [ ] 1.4 与家庭确认各数据类别的保留时间、删除期限、备份轮转和导出范围，并写入 `docs/data-retention-policy.md`
- [ ] 1.5 确定儿科安全审核人、审核流程和首批黄金用例范围；在未完成前将健康回答功能默认关闭
- [x] 1.6 创建不含真实家庭数据的中文合成测试资料集，覆盖语音关键数字、体检报告、育儿文章、冲突资料和多成员私聊
- [ ] 1.7 为所有 P0 决策添加日期、负责人和复核条件，并在 CI 中检查必需 ADR/策略文件存在

## 2. 仓库、工程规范与本地基础设施（privacy-operations）

- [x] 2.1 初始化工作区和 `apps/api`、`apps/worker`、`apps/web`、共享 packages 目录，固定 active-LTS Node.js、包管理器和锁文件
- [x] 2.2 配置 TypeScript strict、`noUncheckedIndexedAccess`、exact optional properties、格式化、静态检查和禁止跨层导入规则
- [x] 2.3 建立统一的测试、类型检查、lint、构建和 OpenSpec 严格校验脚本，并让空骨架在 CI 通过
- [x] 2.4 实现类型化环境变量解析和敏感配置分类；验证缺少生产密钥时 readiness 失败且日志不输出值
- [x] 2.5 创建本地 PostgreSQL/pgvector、Redis 和 S3 兼容对象存储编排，加入无真实数据的初始化脚本
- [ ] 2.6 建立 API、worker、web 基础进程以及 `/health/live`、`/health/ready`，验证可独立启动和优雅停止
- [ ] 2.7 创建 provider mock、channel mock 和 `testkit` fixture 工厂，使本地端到端流程不依赖外网凭证
- [ ] 2.8 配置依赖扫描、secret scanning、容器扫描和禁止提交常见家庭敏感文件的仓库检查
- [x] 2.9 建立显式启用、仅绑定 loopback 的 M0 合成内存体验台，覆盖身份/权限、安全分流、普通记录、关键健康审核候选和幂等 Mock 投递；验证生产/未授权配置拒绝启动、重置/重启清空状态，并明确它不是管理中心、P1 持久链路或真实渠道/云服务

> 2.9 evidence note: `apps/demo` 的 composition、HTTP 边界、静态资产与场景测试已通过；
> `PA_LOCAL_DEMO` 默认关闭，production readiness 使用固定错误码失败关闭，真实 loopback
> 启停与页面访问也已验证。该证据仅关闭 M0 本地合成体验任务，不延伸到 5.8、12.x、
> 管理中心、P1 durability、官方渠道、云 provider 或真实家庭数据。

- [ ] 2.10 建立显式启用、只允许合成数据的本地持久开发栈：受 checksum/锁管理的 migration ledger、幂等 seed、独立 API/worker/Mock channel、非 root Node 镜像、loopback Compose、固定 smoke 与保留卷重启；完整容器 CI 实跑前不得视为完成或外推到 production

> 2.10 implementation note: `PA_LOCAL_DURABLE` 的 host/compose 精确配置门禁、managed
> migration、versioned synthetic seed、长驻 API/worker、摘要型 Mock channel、Dockerfile、
> Compose overlay 与固定 callback/delivery/dedup smoke 已实现。当前本机 Docker 栈已达到
> healthy，并通过固定 smoke、API/worker restart 和再次 smoke；但新增
> `local-durable-compose` CI job 尚无 recorded first-green/0-skip 结果，所以任务保持未勾选。
> 该入口没有持久 Web UI、真实渠道/provider 或 production composition，也不能关闭 2.6、
> 2.7、5.2、5.8 或任何真实家庭发布门槛。

## 3. 核心合同、数据库与可靠异步基座（privacy-operations）

- [x] 3.1 在 `packages/contracts` 定义统一 ID、UTC 时间、可见范围、确认状态、错误码、分页和关联 ID schema，并添加边界解析测试
- [x] 3.2 创建 household、user、channel_identity、membership 和 child 初始迁移，加入每个仓储必须使用 `household_id` 的约束/接口
- [x] 3.3 创建 conversation、message、inbound_event、outbound_message 和 delivery_attempt 迁移及状态约束
- [ ] 3.4 创建 child_fact、fact_version、child_event、stage_state、private_memory 和 source_locator 迁移
- [ ] 3.5 创建 document、document_version、document_chunk、extraction_job、fact_candidate 和对象引用迁移
- [ ] 3.6 创建 knowledge_item、knowledge_version、knowledge_source、knowledge_conflict、practice_feedback 和 pgvector 索引迁移
- [ ] 3.7 创建 review_item、plan、plan_step、reminder、consent、safety_event、audit_event 和 outbox_event 迁移
- [ ] 3.8 为所有关键状态机添加数据库约束和仓储层乐观版本检查，并测试非法转换被拒绝
- [x] 3.9 实现事务 outbox 写入、发布和幂等消费基座，测试事务回滚、重复投递和 worker 崩溃恢复

> 3.9 evidence: transaction rollback and idempotent-consumption tests plus PR #4
> run 31995209811 at `48242e8`; its PostgreSQL/Redis service job ran 8 recovery scenarios
> (including an independently `SIGKILL`ed publisher), the persistent loop, exact-route
> outbox repair, PG cancellation, and queue live tests with 541/541 tests and 0 skips.
- [ ] 3.10 实现按任务类型隔离的队列、重试分类、死信状态和 operator-visible 错误摘要
- [ ] 3.11 实现私有对象存储封装、内容哈希、短期签名 URL 和授权检查，并测试过期和跨家庭访问拒绝
- [ ] 3.12 实现字段级加密端口与本地测试密钥提供者，为外部身份和关键健康字段添加加解密往返测试
- [ ] 3.13 在空数据库与前一迁移状态上运行全部迁移和回滚兼容测试，生成 schema 文档

> 第一阶段生产加固基础 checkpoint（2026-08-20）：已实现 authenticated-key-ID `PAF2`
> keyring、显式单一 PAF1 legacy key、独立稳定 fingerprint key 与 production-only keyring
> static config gate；也已实现先设置 transaction-local `app.household_id` 的 household-scoped
> transaction，以及拒绝 privileged/owner-equivalent/schema-creating identity 的 runtime-role
> baseline preflight。该 checkpoint 不含 RLS policies、grants、外部 role bootstrap、
> role-separated pools、repository 全量迁移、managed KMS/secret custody、stored-envelope
> re-encryption/old-key removal、fingerprint migration、关键健康字段完整保护或真实 non-owner
> production-role 跨家庭负向测试。因此 3.12 仍未完成，本 checkpoint 不改变任何 14.x/15.x
> checkbox，真实家庭数据仍禁止。

> 第二阶段 RLS expand checkpoint（2026-08-24）：`0010` 已验证两个历史 message/member
> 复合外键，并为 22 张 tenant 表和 3 张 service/global 表安装 30 条 fixed-duty policy；
> household-known consumer/failure/reply/bound-delivery 路径也已切到 scoped transaction。
> 迁移有意不执行 `ENABLE/FORCE ROW LEVEL SECURITY`，不创建角色、不授权。外部 role
> bootstrap、精确 ACL、role-separated pools、minimum-projection service locator/procedure、
> 剩余 repository 迁移、最终 enforce migration 与真实 non-owner 跨家庭测试仍缺。因此
> 3.13 与所有 14.x/15.x checkbox 均不因本 checkpoint 改变，真实家庭数据仍禁止。

## 4. 家庭身份、角色与审核治理（household-governance）

- [ ] 4.1 实现家庭初始化命令，创建一个活动宝宝并绑定丈夫的 system_admin/co_guardian 与妻子的 family_steward/co_guardian 角色
- [ ] 4.2 实现有时效、可撤销、受控次数的家庭邀请及身份绑定 API，并覆盖过期/重放/角色提升负向测试
- [ ] 4.3 实现成员撤销和会话/管理登录立即失效，验证历史来源仍保留提交者标识
- [x] 4.4 实现服务端授权策略矩阵，覆盖系统配置、宝宝档案、原件、知识、计划、审核和导出/删除权限
- [ ] 4.5 实现共享事实与成员私人数据的仓储隔离，添加管理员和家庭主理人无法浏览他人私聊的负向集成测试
- [x] 4.6 实现 review_item 生命周期、required_role、比较并交换确认和审计记录
- [ ] 4.7 实现妻子负责关键宝宝事实、知识冲突、核心原则和重要计划的审核路由
- [ ] 4.8 实现冲突对象和裁决流程，验证新信息不会静默覆盖已确认值
- [ ] 4.9 实现关键治理审计查询，确保普通成员不可修改或枚举无权限事件

## 5. 微信渠道骨架与可靠消息流（wechat-conversation）

- [x] 5.1 定义 `ChannelAdapter`、`ChannelCapabilities`、标准入站事件和发送结果合同，并为 mock adapter 建立合同测试套件
- [ ] 5.2 实现 mock webhook：签名/重放验证、事件标准化、入站幂等、事务持久化和快速确认

> 5.2 partial evidence note: P1.3/P1.4 API composition 与 live harness 已实现真实签名 HTTP
> 边界。有效请求在 callback receipt、message、event 与 conversation outbox 的 PostgreSQL
> transaction 提交后返回 202；同一回调重放返回原 event ID 且不增加效果。`0009` 对
> `INVALID_SIGNATURE`、`REPLAY_WINDOW_EXCEEDED`、`INBOUND_EVENT_CONFLICT` 只按可信 route/
> reason/minute 聚合，不接收正文、请求头或身份；API 等待其独立提交后才返回 401/409，记录失败
> 或 1 秒超时固定返回 503，精确重复不记安全事件。API webhook/readiness 不依赖 Redis。新增
> API-only live 场景不启动 worker，经 5 次预热后顺序测量 25 个唯一回调，以 nearest-rank
> 断言完整 202 响应 p95 < 1000ms，并要求全部 outbox pending、sink 计数为 0。2026-08-24
> 本机 Docker 完整门禁已执行 81 个测试文件、854 个测试且 0 skip，包含本文件 4 个 live
> 场景。任务仍保持未勾选，因为尚缺同一分支可引用的 GitHub CI 0-skip 证据；M0
> 内存体验台和 unit test 不能替代该证据，本断言也不是 15.4 的完整性能报告。

- [ ] 5.3 实现消息/媒体下载任务，校验类型和大小后写入私有对象存储，不在队列载荷中传正文
- [x] 5.4 实现 outbound message ledger、发送 lease、有限重试、永久失败和重复发送防护
- [ ] 5.5 基于 P0 ADR 实现一个经过验证的官方微信适配器，并通过与 mock 相同的合同测试
- [ ] 5.6 实现微信身份到家庭成员的绑定与未绑定加入流程，验证未绑定用户无法读取宝宝信息
- [ ] 5.7 实现渠道窗口/消息类型能力检查和不可投递恢复状态，禁止任何非官方绕过逻辑
- [ ] 5.8 用合成消息完成 mock 端到端收发、重复回调、渠道超时和服务重启测试

> 5.8 evidence note: PR #4/run 31995209811 已实际运行较早的持久 Mock 收发、duplicate、
> timeout/`send_uncertain` 与异步恢复分支。P1.3 现已实现缺失的完整签名 HTTP composition、
> 独立 sink、API/worker `SIGKILL`/restart、恢复后一次投递、duplicate 无新增效果、
> fixed-safe-template 正文哈希验收、accepted-without-ack → `send_uncertain`，以及等待 retained
> delivery job 完成后证明 worker 再重启不重发，并加入子进程日志披露扫描。
> P1.4 还在同一文件验证拒绝安全聚合跨重启保留，并加入无 worker 的 ACK p95 场景。该文件已在
> 2026-08-24 本机 Docker 完整 gate 中 0 skip 实际运行；任务继续保持未勾选，因为尚缺同一分支
> 的 GitHub CI 留档。M0 本地体验台仍是独立内存验收；queue repair 也不构成官方渠道状态查询或未知
> 发送重试许可。运行方法见
> `docs/runbooks/persistent-synthetic-http-restart.md`。
- [ ] 5.9 在禁用真实外发的测试环境完成官方回调验证和合成/批准的 smoke message，记录操作手册

## 6. 安全控制面（safety-triage）

- [x] 6.1 定义版本化风险等级、触发代码、紧急模板和禁止能力合同，完成中文消息模板审核接口
- [x] 6.2 实现本地高召回安全规则加载、版本校验和在主模型前执行的 pre-check
- [x] 6.3 实现结构化安全分类 provider 端口、mock 和超时保守回退，不存储模型推理链
- [x] 6.4 实现紧急回复渲染，保证“立即行动”在免责声明、解释和引用之前
- [x] 6.5 实现诊断确定性、处方调整、个性化剂量、缺失升级行动和未知引用的 post-generation validator
- [x] 6.6 实现安全事件最小化审计和 rule/template version 记录，验证私聊无关内容不进入事件
- [x] 6.7 建立儿科审核黄金集 runner、结果报告和发布阻断逻辑，覆盖紧急、尽快评估、居家观察和禁止剂量场景
- [ ] 6.8 注入安全分类故障、规则缺失和主模型超时，验证系统只输出保守模板且不执行普通行动
- [x] 6.9 增加健康回答 kill switch；未通过专家门槛时只允许安全分流和明确边界回复

## 7. 对话 Agent 基础闭环（parenting-agent, safety-triage）

- [x] 7.1 定义版本化 `AgentDecision`、RecordProposal、PlanProposal、ReviewProposal 和 citation schema，并创建无效输出测试集
- [ ] 7.2 实现对话 job 状态机：安全、身份/权限、意图、上下文、检索、生成、验证、持久化和发送
- [ ] 7.3 实现中文单意图/多意图识别和关键实体提取，覆盖咨询、健康、资料、记录、计划、纠错、隐私和情绪支持
- [ ] 7.4 实现成员级多轮窗口和指代解析，验证不同成员只共享已批准事实而不串接私聊
- [ ] 7.5 实现最小必要 context builder，加入 token/字符预算并验证无关原件和私人记忆被排除
- [ ] 7.6 实现简单问题直答、复杂问题 1-3 个关键追问和“先给安全帮助”的响应策略
- [ ] 7.7 实现结构化 generation provider 端口、mock、超时、后备提供者和 usage 元数据记录

> Synthetic durable-generation checkpoint（2026-08-24）：`0011` 已增加
> household-scoped run/attempt/source manifest、加密最小请求/成功回复、ID-only
> outbox、租约 fencing、有界尝试与原子 reply/receipt/finalization；过期
> `calling` 会进入 `call_uncertain` 并落固定 fallback，不盲目重试。OpenAI
> Responses 候选 adapter 仅接受代码固定 `gpt-5.4-mini-2026-03-17`、strict
> structured output 和 synthetic classification；scheduler/handler 仅允许一条代码审阅的
> 公开合成文本，输出还必须重跑 `healthAnswersEnabled: false` 的本地 safety gate 与
> post-validator。`openai-default/provider_default` 只是代码 attestation，不是区域/保留
> 批准。独立 test-only live-key profile 不接 `0011`、数据库、API/default worker 或渠道；每次
> 受保护 GitHub Environment 人工审批创建一笔新的最多 1-call campaign，固定
> commit/run/`GITHUB_RUN_ATTEMPT=1`/kill epoch，并只保留 fixture/request digest 与
> body-free usage/safety 证据。当前 private repo 缺少可用的 branch/Environment 保护，真实 smoke
> fail closed 且不得公开绕过；accepted live run、runtime/default composition、授权
> context/retrieval 与 fallback provider 仍缺；config static readiness 在 development 和
> production 都保持不可用。因此 **6.8、7.2 与 7.7 仍保持未勾选**，adapter/profile/state
> machine code ready 不等于可填入 key 直接启动。

- [ ] 7.8 实现 citation validator、权限 validator、确认策略 validator 和 outbound payload validator
- [ ] 7.9 实现白名单行动应用器，覆盖普通记录、候选审核、候选计划和提醒确认，拒绝越权或未确认关键变更
- [ ] 7.10 实现专业、温和、简洁、有行动感的中文回答渲染和来源/不确定性表述
- [ ] 7.11 实现自然语言纠错、撤销记录、停止提醒和“不要形成长期记忆”等命令
- [ ] 7.12 实现情绪支持路由与伤害风险切换，确保私人情绪不进入共享上下文
- [x] 7.13 完成 mock WeChat 从入站到最终回复、记录候选和审核项的端到端测试

## 8. 语音交互（wechat-conversation, parenting-agent）

- [ ] 8.1 实现语音媒体安全下载、格式规范化和私有对象引用，不将原始音频放入队列载荷
- [ ] 8.2 实现 SpeechProvider、mock 和一个经 P0 批准的成熟云 ASR adapter（满足门槛时优先阿里云智能语音交互），记录提供者区域、版本、时延和置信度；不得自研、训练或部署语音识别引擎
- [ ] 8.3 实现中文转写片段与体温、年龄、体重、药名、剂量、时间和持续时长关键字段检测
- [ ] 8.4 实现低置信度关键字段的局部确认对话，验证无需用户重说整段语音
- [ ] 8.5 实现长语音多意图摘要与用户纠正流程，覆盖记录和计划同时出现的场景
- [ ] 8.6 实现默认文字回复和按次语音回复开关，确保紧急/用药/关键数字始终同时提供文字
- [ ] 8.7 用合成语音黄金集评估关键数字、方言/噪声失败和 ASR 超时降级，并生成报告

## 9. 宝宝档案、时间线与长期记忆（child-profile-memory）

- [ ] 9.1 实现单活动宝宝约束和最小档案 API，覆盖早产/孕周和矫正月龄计算边界测试
- [ ] 9.2 实现 child fact、fact version 和 source locator 服务，所有事实写入都带来源和确认状态
- [ ] 9.3 实现 child event 和 stage state 服务，验证单次事件不会自动形成永久标签
- [ ] 9.4 实现记忆有效期、复核时间和历史降权任务，覆盖过期状态不再作为当前事实
- [ ] 9.5 实现共享宝宝记忆与成员私人记忆服务和查询边界
- [ ] 9.6 实现“记住”“你记得什么”“忘掉”“刚才记错了”流程，关键健康变更进入妻子审核
- [ ] 9.7 实现从多次事件提出阶段状态候选，但不得自动确认的规则
- [ ] 9.8 实现成长时间线查询，按状态展示已确认、待确认、存疑和已撤销信息
- [ ] 9.9 添加档案/事件/记忆的权限、来源、版本、时效和删除集成测试

## 10. 宝宝与育儿资料处理管线（document-ingestion）

- [ ] 10.1 实现微信单份和管理中心批量资料登记 API，返回批次与单文件状态
- [ ] 10.2 实现扩展名/真实媒体类型、大小、页数、内容哈希、恶意内容检查和隔离状态
- [ ] 10.3 实现不可变原件、document version、处理版本和重复文件检测
- [ ] 10.4 定义版本化 provider-neutral RawDocument，并实现 PDF 原生文本和 DOCX 提取 adapter，保留阅读顺序、表格单元格、页码/段落 locator 与解析器版本
- [ ] 10.5 实现一个经 P0 批准的成熟云 OCR provider adapter（满足门槛时优先阿里云 OCR `2021-07-07`）、扫描页检测和字段级文字/坐标/置信度输出；默认/生产 composition 不得自研、训练或部署 OCR 引擎。受监督本地 Alpha 的 ASQ-3 Docling 产品例外不完成本任务
- [ ] 10.6 实现宝宝资料、育儿资料和待确认的分类器与低置信度人工确认
- [ ] 10.7 实现宝宝报告 typed extraction，覆盖报告日期、生长指标、医生建议和复查候选
- [ ] 10.8 实现育儿资料 candidate extraction，覆盖原则、方法、年龄、场景、步骤、观察和停止条件
- [ ] 10.9 实现网页 allowlist/安全抓取、规范 URL、时间快照、正文哈希和登录失败替代提示
- [ ] 10.10 实现字段级重复/冲突检测和 review_item 生成，验证模型不能静默选择冲突值
- [ ] 10.11 实现可恢复的处理阶段、有限重试、单文件失败隔离、取消和 reprocess 新版本
- [ ] 10.12 使用合成 PDF、DOCX、扫描图、模糊数字、加密 PDF 和恶意伪装文件完成集成测试
- [ ] 10.13 生成文档处理质量报告，列出字段准确率、低置信度召回、失败率和平均处理时延

## 11. 私人育儿体系与检索（parenting-knowledge）

- [ ] 11.1 实现资料态度：整体认可、部分认可、仅参考、暂不确定、明确不采用
- [ ] 11.2 实现 principle/evidence/method/case/exclusion 类型和方法卡完整字段校验
- [ ] 11.3 实现妻子知识审核：批准、编辑、备选、仅参考、驳回和废弃，并记录理由与来源
- [ ] 11.4 实现同主题/年龄/场景观点冲突检测和优先、条件并存、备选、全部排除裁决
- [ ] 11.5 实现家庭育儿体系不可变版本发布、diff、历史查看和回退
- [ ] 11.6 实现文档切块、embedding provider、pgvector 写入和按家庭/可见性/状态/年龄/主题过滤
- [ ] 11.7 实现结构化事实查找、向量候选、可选 lexical/rerank 和明确优先层级的 retrieval pipeline
- [ ] 11.8 实现检索返回 source locator、知识版本和 pending 标签，拒绝未知或伪造引用
- [ ] 11.9 实现受控权威网络检索 adapter、来源 allowlist、时间快照和禁止自动发布到家庭体系
- [ ] 11.10 实现方法实践反馈关联，区分家庭经验与医学证据并处理干扰因素
- [ ] 11.11 建立知识优先级、已驳回内容排除、冲突不随机选择和引用可追溯黄金评测
- [ ] 11.12 用一小批合成/授权育儿资料发布家庭体系 v1 测试版并完成妻子审核流程验收

## 12. 管理中心（management-center）

- [ ] 12.1 实现微信身份登录 handoff、短期安全会话、HTTP-only cookie、CSRF 和成员撤销失效
- [ ] 12.2 建立响应式中文应用壳、角色路由和服务端权限拒绝页面
- [ ] 12.3 实现首页待确认、宝宝近况和资料处理三块优先信息，避免无行动价值的仪表盘
- [ ] 12.4 实现文件/网页批量上传、批次进度、单项失败、重试、取消和状态刷新
- [ ] 12.5 实现聚合审核队列和关键健康/冲突禁止批量确认规则
- [ ] 12.6 实现宝宝档案与成长时间线，展示来源、状态、原件短期链接和版本历史
- [ ] 12.7 实现家庭育儿体系主题、方法、冲突、来源、实践反馈、版本发布和回退界面
- [ ] 12.8 实现成员邀请、角色/权限影响预览、撤销和审计可见性
- [ ] 12.9 实现计划、负责人、提醒、主动授权、免打扰和未投递状态界面
- [ ] 12.10 实现数据导出/删除请求界面及破坏性操作二次确认
- [ ] 12.11 添加管理中心无跨成员私聊浏览器的权限回归测试
- [ ] 12.12 在手机窄屏、桌面、键盘导航和基础无障碍检查下完成主要任务验收

## 13. 计划、提醒与主动跟进（care-plans-follow-up）

- [ ] 13.1 实现计划草案、明确确认和最小结构校验，普通咨询不得自动创建计划
- [ ] 13.2 实现有效家庭成员责任分配和最小必要任务视图，拒绝已撤销成员
- [ ] 13.3 实现分类 consent 和主动消息默认关闭、即时撤销
- [ ] 13.4 实现家庭时区、免打扰、渠道窗口和延后发送计算，覆盖夏令/日期边界测试
- [ ] 13.5 实现报告复查候选到确认提醒流程，未确认项不得进入调度
- [ ] 13.6 实现带触发原因、计划上下文和完成/推迟/暂停/停止选项的跟进渲染
- [ ] 13.7 实现最大无响应次数和自动暂停，不把沉默记录为方法失败
- [ ] 13.8 实现计划暂停、恢复、完成、取消和关联提醒重排/撤销
- [ ] 13.9 实现计划复盘和 knowledge method/practice feedback 关联
- [ ] 13.10 实现 reminder occurrence 幂等键和服务重启/重复消费不重复发送测试
- [ ] 13.11 完成一条显式提醒和一条 5 天计划的 mock 端到端验收，主动类别保持 feature flag 关闭

## 14. 隐私、导出、删除、审计与可观测性（privacy-operations）

> Synthetic generation 已实现固定语料最小化、代码固定 provider descriptor、无自由文本的
> durable attempt 元数据，以及独立的人工审批 1-call cloud-smoke profile。该 smoke 每次新
> dispatch/Environment 审批都是新 campaign，Actions rerun 必须在 fetch 前拒绝；当前 GitHub
> 保护控制缺失使 live run 禁止执行。它也没有完成字段级数据清单、真实 region/retention 审批、所有 provider 路径的
> 调用审计、生产密钥托管、删除/导出或可观测性闭环。因此 **14.1、14.3 及其他未完成的
> 14.x checkbox 全部保持未勾选**；本 checkpoint 不改变任何已有 14.x 状态，真实家庭数据仍禁止。

- [ ] 14.1 创建字段级数据清单，记录分类、用途、可见性、加密、provider 暴露、保留和删除行为
- [x] 14.2 实现结构化 allowlist 日志、统一 redaction 和日志扫描测试，禁止消息/转写/报告/提示全文
- [ ] 14.3 实现 provider request data minimization 和调用审计，验证未批准区域只允许合成数据
- [ ] 14.4 实现敏感原件读取、导出、删除、权限变更、关键审核和 provider 配置审计
- [ ] 14.5 实现家庭数据导出 worker、状态、短期下载和成员私人内容授权边界
- [ ] 14.6 实现成员私人记忆、资料和整个家庭的受控删除工作流及立即停止使用语义
- [ ] 14.7 实现按数据类别配置的过期清理和备份轮转标记，验证删除不会被缓存重新引入
- [ ] 14.8 配置 OpenTelemetry traces/metrics、队列/提供者/文档/安全/提醒指标和非敏感标签检查
- [ ] 14.9 实现短期、审计化、自动过期的 redacted debug bundle，默认关闭
- [ ] 14.10 实现微信外发、语音、OCR、网络检索、主动消息和健康回答独立 kill switches
- [ ] 14.11 建立加密备份和恢复脚本，完成一次演练并验证撤销成员/取消提醒不会复活
- [ ] 14.12 执行 webhook 重放、横向/纵向越权、签名 URL 过期、secret/log 扫描和删除集成测试

## 15. 性能、部署与家庭私测发布（all capabilities）

> OpenAI fixed-synthetic cloud smoke 即使取得首次 protected live green，也只证明单一固定
> provider contract。它不证明 production deployment/rollback、全路径性能、完整 traceability、
> 全套 CI/security/privacy/golden gate、provider region/retention、删除/恢复、RLS enforce、官方
> 微信或家庭私测。因此本 checkpoint **不勾选任何 15.x task**。

- [ ] 15.1 为 api、worker、web 创建最小权限、多阶段生产镜像并生成 SBOM
- [ ] 15.2 创建 vendor-neutral 生产部署模板、迁移 job、secret 清单、readiness 和独立 worker concurrency 配置
- [ ] 15.3 编写备份前迁移、兼容回滚、feature-flag 回退和外发 smoke test runbook
- [ ] 15.4 运行 webhook ack、普通文字、语音、批量文档和队列 backpressure 性能测试并生成 p50/p95 报告
- [ ] 15.5 完成全量需求场景的 traceability 清单：每个 Requirement/Scenario 映射到测试或人工验收步骤
- [ ] 15.6 严格运行 typecheck、lint、unit、contract、integration、E2E、security/privacy、golden eval 和 `openspec validate --strict`
- [ ] 15.7 确认微信权限、provider 区域、保留策略、日志扫描、删除、恢复和安全黄金集全部通过发布门槛
- [ ] 15.8 仅为丈夫和妻子绑定真实微信身份，保持额外照护者、主动消息和高风险能力默认关闭
- [ ] 15.9 导入少量真实宝宝资料，完成妻子字段审核、来源追溯和删除演练后再扩大资料范围
- [ ] 15.10 导入一小批育儿资料并发布家庭体系 v1，完成来源解释、冲突和已驳回内容回归验收
- [ ] 15.11 依次启用语音、显式提醒、计划回访和额外照护者，每次启用前后执行对应 kill-switch 演练
- [ ] 15.12 记录家庭私测反馈、未决风险、指标基线和下一轮 OpenSpec change 候选，不在本 change 中无范围扩张
