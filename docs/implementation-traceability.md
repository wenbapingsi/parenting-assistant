# 首个里程碑与 P1 工程基座实现追踪

更新日期：2026-08-17

## 1. 范围与状态口径

本文追踪首个工程里程碑 **M0：合成数据、文字渠道、受控 Agent 的本地纵向切片**，以及其上新增的 **P1.1 持久文字闭环**和 **P1.2 合成异步恢复/不确定发送处置**切片。它们都不是产品路线图中的阶段出口，也不允许处理真实家庭数据。M0 仍保留内存 Agent 验收路径；P1.1 提供显式测试 composition：签名 mock 回调 → PostgreSQL 入站/outbox → ID-only BullMQ job → 事务内 deterministic safety/fallback 回复 → PostgreSQL outbound/delivery outbox → ID-only delivery job → 发送前重新授权 → 幂等 Mock transport。P1.2 增加 service-wide publisher/reconciler、审计化 queue repair、retained terminal 语义、可取消 PostgreSQL transaction 和有界发送 finalization。默认生产 worker 仍 fail-closed。

P1 新增证据包括：统一的 shared channel schemas；PostgreSQL `0003` governance repository/context-bound 字段保护；`0004` durable bound/unbound ingress；`0002`/`0005`/`0006` transactional outbox、reconciliation 与 durable consumer failure；`0007` durable reply/delivery/onboarding fencing；`0008` service indexes、publisher lease purpose 和无正文 repair 审计；BullMQ ID-only queue adapter 与 retained 五态；PG intent → Redis exact observation/mutation → PG fenced finalization；deterministic processor、独立授权 sender 与 service-only onboarding dispatcher；query cancellation 和有界发送时序；API production durability/runtime gates；阿里云 NLS/OCR 候选适配器；以及本地 compose 和合成语料。它们只在 mock/合成边界组合，不包含官方微信或真实云服务。

规范依据：

- `openspec/changes/build-family-parenting-agent-mvp/specs/*/spec.md`
- `openspec/changes/build-family-parenting-agent-mvp/design.md`
- `openspec/changes/build-family-parenting-agent-mvp/tasks.md`（仅当整个任务语义已有代码、测试和门槛证据时才勾选）
- `docs/product-architecture-roadmap.html`
- `docs/release-gates.md`

状态只允许以下三种：

- **done**：列出的具体场景在表中声明的本地/合成边界内已有实现和可执行测试。它不表示整个 Requirement、路线阶段或生产发布已经完成。
- **partial**：已有合同、策略、单元测试或内存路径，但仍缺持久化、服务接线、完整场景、生产适配或验收证据。
- **blocked**：尚无安全可用的产品路径，或被明确的外部/发布门槛阻断。

本地门禁覆盖仓库安全与跨层边界、Prettier、TypeScript、ESLint、构建、测试和 OpenSpec strict validation。测试数量随 P1 变更增长，因此本文不固定易失效的精确数字。当前本机没有 `PA_DB_MIGRATION_TEST_URL` 或 `PA_REDIS_TEST_URL`，P1.2 live suites 会明确跳过；当前分支的 GitHub service CI 尚待运行。GitHub PR #3 只已在 pgvector/PostgreSQL 与 Redis services 上通过较早的 `0007` 和跨队列 Mock 闭环。所有用例仅使用合成数据、mock/injected provider transport、SQL mock 或隔离的临时数据库/队列命名空间；没有官方微信、真实阿里云调用或真实家庭资料。

## 2. Requirement / Scenario 追踪矩阵

### 2.1 工程合同、隐私与运行基线

| ID   | Requirement / Scenario                                                  | 代码证据                                                                                                       | 测试证据                                                                              | 状态    | 未闭环项                                                                                                                                                |
| ---- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 | Design §13：统一 ID、UTC、错误、分页、关联 ID 和严格 API 边界           | `packages/contracts/src/primitives.ts`、`api.ts`                                                               | `packages/contracts/test/primitives.test.ts`、`agent-api.test.ts`                     | done    | 仅合同层完成；Fastify OpenAPI 尚未从共享 Zod 自动生成。                                                                                                 |
| F-02 | privacy-operations「凭证与密钥不得进入代码和日志」/「配置缺少生产密钥」 | `packages/config/src/index.ts`、API webhook/governance production request gates                                | config、API readiness 与每条 governance route 的 fail-closed 测试                     | done    | 已证明缺配置/DB/field-protection gate 时业务服务不执行；尚无生产 secret manager 集成与轮换演练。                                                        |
| F-03 | privacy-operations「日志默认不包含敏感正文」/「模型调用失败」           | `packages/observability/src/index.ts`；Agent fallback 不返回 provider 细节                                     | `packages/observability/src/index.test.ts`、`packages/agent/src/orchestrator.test.ts` | partial | allowlist logger 尚未强制注入所有 API、worker、数据库、队列和 provider 路径。                                                                           |
| F-04 | privacy-operations「对外部提供者实施数据最小化」/「提供者区域未批准」   | generation policy；`media.ts`、`aliyun-nls.ts`、`aliyun-ocr.ts` 的 fail-closed adapter                         | provider policy、NLS 和 OCR injected transport/client 测试                            | partial | 候选适配器不等于 provider 审批；没有真实凭证/live 调用、字段级暴露清单、API/worker composition 或取消后的上游结果处置证据。                             |
| F-05 | privacy-operations「家庭和成员数据严格隔离」/「缺少家庭范围的查询」     | scope guard、PG governance/ingress/outbox repositories、UUIDv7 与跨家庭复合外键                                | DB 仓储/迁移/授权负向测试；live PostgreSQL suites 需显式 URL                          | partial | 外部身份字段已保护，但关键健康字段、RLS、生产角色和真实跨家庭服务集成仍未完成；本机 live suites 跳过。                                                  |
| F-06 | privacy-operations「提供安全的功能开关和降级控制」                      | 配置默认关闭高风险能力；health/outbound/provider approval 均 fail closed                                       | config、agent、worker、ASR/OCR 未批准敏感数据负向测试                                 | partial | ASR/OCR adapter 尚未组合进运行任务；网络检索和主动消息也没有任务级全局 kill-switch 演练。                                                               |
| F-07 | privacy-operations「运行状态可观察且不泄露隐私」                        | live/ready、API production request gates、queue readiness/events、机器值 allowlist                             | API、queue、worker、observability 测试                                                | partial | 运行 probes 有界且不回显错误原文；尚无已验证的生产监控、队列积压告警、对象存储/provider 健康或跨服务仪表盘。                                            |
| F-08 | Design §2：领域写入与异步任务使用 transactional outbox                  | `0002`–`0008`、service publisher/reconciler、幂等 receipt、audited repair、durable reply/delivery repositories | DB/queue/worker unit、迁移测试、PG query-cancel live 与 P1.2 recovery live harness    | partial | processor 写入与 receipt 同事务；service recovery/repair 代码已实现。当前 live CI 待运行，且仍缺默认 production composition 与 network-partition 证据。 |

### 2.2 微信渠道与可靠消息流

| ID   | Requirement / Scenario                                                        | 代码证据                                                                                                   | 测试证据                                                                 | 状态    | 未闭环项                                                                                                                      |
| ---- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| C-01 | wechat-conversation「使用官方且可替换的微信接入」/「生产适配器尚未验证」      | `packages/channels/src/runtime-policy.ts`；`docs/adr/wechat-adapter-selection.md`                          | `packages/channels/test/mock-adapter.test.ts` 的生产拒绝用例             | done    | 这里只完成“拒绝未验证适配器”的负向场景；启用官方适配器仍为 blocked。                                                          |
| C-02 | 同 Requirement /「启用经过验证的生产适配器」                                  | 仅有 adapter interface 与 mock；没有官方实现                                                               | 无官方合同测试或 smoke 证据                                              | blocked | 需要家庭提供官方账号/应用类型、权限和合成回调/回复验证。                                                                      |
| C-03 | 「验证入站消息真实性」/「合法回调」「非法或重放回调」                         | shared channel schemas、`mock-adapter.ts`、`inbound-webhook.ts`                                            | contracts channel、mock adapter、inbound webhook 与 API 测试             | partial | HMAC、过去/未来时间窗、严格标准化和失败前不落库已在 mock 中验证；官方签名/加密规则未知。                                      |
| C-04 | 「将微信身份绑定到家庭成员」/「已绑定成员发起会话」「未绑定身份请求宝宝信息」 | governance service、`0003`/PG repository、邀请绑定 API、`0004` ingress、service-only onboarding dispatcher | domain/API/PG governance、persistent ingress、onboarding dispatcher 测试 | partial | PG 已保护外部 identity，未绑定者不能进入家庭/Agent；仍缺真实 proof issuer、默认生产 composition 和跨进程撤权证据。            |
| C-05 | 「支持核心消息类型」/「文字消息」                                             | shared schema、PG ingress、deterministic processor、`0007` outbound/delivery ledger                        | contracts、ingress、worker 与显式 PG+Redis live-loop 测试                | partial | 合成 Mock 文字链已组合，但本机 live 用例跳过且官方微信未实现；不代表生产回复链路。                                            |
| C-06 | 同 Requirement /「图片或文件消息」「不支持的媒体」                            | 共享合同声明 image/file/media 边界；API 当前明确只启用 text                                                | `packages/contracts/test/channel.test.ts`                                | partial | 没有媒体下载、真实 MIME/大小校验、对象存储、隔离或处理任务。                                                                  |
| C-07 | 「支持语音输入与关键字段确认」/ 全部场景                                      | `SpeechProvider` 与 Aliyun NLS 一句话识别候选 adapter；语音仍默认关闭                                      | injected token/HTTP、超时、大小/时长、未批准敏感数据 fail-closed 测试    | partial | 没有渠道媒体下载/私有存储、真实云 smoke、关键数字字段提取置信度或局部确认状态机；provider 审批未完成。                        |
| C-08 | 「保证入站幂等和快速确认」/「重复投递」「长耗时请求」                         | PG callback receipt、bound transaction/outbox、unbound onboarding ledger、ID-only queue、service recovery  | ingress、API、outbox、worker、duplicate 与独立 `SIGKILL` live harness    | partial | 长耗时工作不在 webhook 内执行；recovery harness 已新增但本机 skip、GitHub live CI 待运行，默认 production composition 仍缺。  |
| C-09 | 「明确消息交付状态」/「暂时性发送失败」「永久失败」                           | `0007` ledger/fenced sender、retained terminal、bounded finalization、`send_uncertain`                     | DB/worker retry、deadline/abort/late-result、lease-expiry 与 repair 测试 | partial | queue repair runbook 已有；没有官方渠道回执/status lookup 或明确未送达 repair，因此 `send_uncertain` 只能保持未知且禁止重发。 |
| C-10 | 「遵守渠道发送能力与消息窗口」                                                | adapter capabilities 与生产 adapter gate                                                                   | 部分 capability 合同测试                                                 | partial | 尚未在发送时执行 active window、主动权限、免打扰和不可投递恢复策略。                                                          |

### 2.3 安全控制面

| ID   | Requirement / Scenario                                              | 代码证据                                                                               | 测试证据                                                                            | 状态    | 未闭环项                                                                                |
| ---- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| S-01 | safety-triage「健康与安全检查优先于普通回答」/「呼吸危险信号」      | `packages/safety/src/precheck.ts`、`control-plane.ts`；Agent 在身份和模型前执行 safety | `packages/safety/test/safety.test.ts`、`packages/agent/src/orchestrator.test.ts`    | done    | 本地规则行为完成；真实启用仍受专家门槛阻断。                                            |
| S-02 | 「使用可解释的风险等级」/「紧急等级」「信息不足」                   | 版本化风险等级、trigger code、rule pack 和分类器 fallback                              | `packages/safety/test/safety.test.ts`                                               | done    | 尚无儿科专家黄金集证明召回率满足发布门槛。                                              |
| S-03 | 「紧急响应先给行动」/「宝宝可能处于紧急状态」                       | `packages/safety/src/templates.ts`                                                     | emergency section-order 测试                                                        | done    | 模板目录仍标记待专家审核，不能据此开放真实家庭健康功能。                                |
| S-04 | 「安全行动不得等待家庭审核」/「照护者触发紧急响应」                 | safety 在授权前返回；domain `immediate_safety` policy                                  | orchestrator、trusted runtime、review-policy 测试                                   | done    | 家庭安全事件的持久化和授权广播尚未实现。                                                |
| S-05 | 「不执行诊断、处方和剂量计算」/「用户要求诊断」「用户要求计算药量」 | 高召回规则与 post-generation validator                                                 | safety 与 orchestrator 负向测试                                                     | done    | 仍需专家禁止能力黄金集作为发布证据。                                                    |
| S-06 | 「可解释资料但不覆盖医生结论」/ 两个场景                            | 只有禁止确定诊断的后置规则                                                             | 无报告解释/冲突集成测试                                                             | blocked | 依赖文档管线、来源分层和报告事实模型。                                                  |
| S-07 | 「关键健康字段必须回显确认」/「OCR 体温不清晰」                     | ASR/OCR provider contracts、OCR word confidence/coordinates；VOICE/OCR 默认关闭        | injected NLS/OCR adapter 边界和 synthetic critical-field corpus 测试                | partial | provider 输出基础存在，但尚无媒体管线、字段级置信度决策、关键数字回显或局部确认状态机。 |
| S-08 | 「安全依赖失败时保守回退」/「安全分类超时」                         | 本地规则、分类器超时和 conservative fallback                                           | `packages/safety/test/safety.test.ts`                                               | done    | fallback 审计目前只进入内存状态。                                                       |
| S-09 | 「安全规则版本化和可审计」/「复盘紧急响应」                         | `packages/safety/src/audit.ts`，不保存原始消息                                         | safety audit 与 trusted runtime 测试                                                | partial | 没有不可篡改持久化、授权查询、升级结果写回和保留策略。                                  |
| S-10 | 「私测前通过专家安全验收」/ 两个发布失败场景                        | `docs/release-gates.md` 明确硬阻断；健康回答默认关闭；`release:check` 执行发布门槛     | v1.1.0 的 17 个合成用例通过工程预期，但数据集明确标记 `expertReviewStatus: pending` | blocked | 儿科审核人、专家审核后的黄金集、阈值和签署记录仍未完成；门槛会按设计失败。              |

### 2.4 家庭治理、隐私边界与审核

| ID   | Requirement / Scenario                                                | 代码证据                                                                                       | 测试证据                                                              | 状态    | 未闭环项                                                                                                       |
| ---- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| G-01 | household-governance「建立单家庭角色模型」/「照护者尝试系统管理」     | 四角色 permission matrix；初始化命令服务端固定夫妻角色                                         | authorization 与 household-governance 测试                            | done    | done 只表示角色策略；生产 composition 与外部验收仍见 G-02。                                                    |
| G-02 | 同 Requirement /「初始化家庭角色」                                    | `0003`、PG repository 与 domain service 创建 active child、夫妻 membership/bindings            | domain/API/PG repository 与迁移测试                                   | partial | PG 实现存在，但 `0003` 只支持空库 bootstrap；生产 API 未接真实 proof/protector/DB，且本机 live PG 未执行。     |
| G-03 | 「通过邀请加入家庭」/ 全部场景                                        | PG 加密 invitation/identity lookup、TTL/撤销/次数、token hash、受限角色 redemption API         | 过期/撤销/耗尽/重放/并发/角色提升的 domain、API 与 PG tests           | partial | service-only onboarding sender 已有；仍缺真实微信 proof issuer、生产 composition 和跨进程恢复证据。            |
| G-04 | 「支持成员撤销和权限收回」/「撤销照护者」                             | PG 同事务撤销 membership、bindings、handoffs、sessions；authorization reads 加锁线性化         | governance/API/PG 撤权与并发 race tests；Agent 内存 pre-send 复核     | partial | PG 语义已实现并保留 attribution；尚未连接生产 Agent/worker resolver、delivery authorization 与 live 基础设施。 |
| G-05 | 「妻子负责关键内容确认」/ 核心原则、管理员修复                        | `reviewPolicyFor` 将关键类别和管理员修复路由到 family_steward                                  | `packages/domain/test/review-policy.test.ts`                          | partial | 核心原则/管理员修复尚未从实际服务创建持久 review item，也没有通知。                                            |
| G-06 | 「按信息级别执行确认策略」/ 日常记录、关键健康事实、紧急风险          | auto-apply、family-steward-review、immediate-safety 三路策略；Agent 生成普通事件或关键审核候选 | orchestrator、trusted runtime、review-policy 测试                     | partial | 路径目前写入内存状态；审核批准结果尚未发布成正式版本。                                                         |
| G-07 | 「区分共享内容和私人对话」/「私聊包含宝宝事实和个人情绪」             | private boundary；只有明确 child-only 观察可自动记录，混合成员内容一律追问                     | authorization 与多组混写负向测试                                      | partial | 当前仍是保守启发式边界；字段级提取、显式分享摘要与二次确认尚未实现。                                           |
| G-08 | 「共享前执行最小必要原则」/「家庭主理人审核宝宝事实」                 | system_admin/family_steward 不能越权读取他人 private；provider context 只取当前成员私有偏好    | authorization 与 trusted runtime 负向测试                             | partial | 审核视图/API 尚无；关键候选仍需专门的最小证据投影，不能直接暴露原对话。                                        |
| G-09 | 「冲突信息不得静默覆盖」/「两个体重值冲突」                           | `knowledge_conflict` review route；review transition 保留 proposed/current 值                  | review-policy、review-item 测试                                       | partial | 没有冲突检测、冲突对象、两个来源版本或裁决发布服务。                                                           |
| G-10 | 「记录所有关键治理操作」/「核心原则被驳回」                           | review CAS audit；PG governance 初始化/邀请/登录/撤权最小 allowlisted audit records            | review-item 与 household-governance audit 测试                        | partial | 身份治理最小审计可持久化；仍无防篡改策略、核心原则业务接线或授权审计查询。                                     |
| G-11 | Design §10：review item pending→approved/edited/rejected/expired，CAS | `packages/domain/src/review-item.ts`                                                           | `packages/domain/test/review-item.test.ts` 的角色、过期版本、终态覆盖 | done    | 仅纯 domain 状态机完成；尚未接 PostgreSQL `WHERE version = ?`、API 和 outbox。                                 |

### 2.5 受控 Agent

| ID   | Requirement / Scenario                              | 代码证据                                                                                     | 测试证据                                      | 状态    | 未闭环项                                                                                                |
| ---- | --------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------- |
| A-01 | parenting-agent「识别单个或多个用户意图」           | `packages/agent/src/intents.ts` 返回去重 intent 列表                                         | orchestrator 的咨询、记录、健康、计划相关路径 | partial | 没有独立多意图黄金集；回复尚未稳定总结任务及逐项处理顺序。                                              |
| A-02 | 「在回答前组装最小必要上下文」/「妻子询问宝宝夜醒」 | `AgentContext`、最多 5 条 shared event、当前成员 private preferences、allowed source IDs     | trusted runtime 当前成员隔离测试              | partial | 上下文来自内存 fixture，不是受授权仓储；无 child age、active plan、confirmed knowledge 查询与预算指标。 |
| A-03 | 「根据问题复杂度决定是否追问」/ 两个场景            | 记录、计划、隐私请求有结构化 clarification                                                   | orchestrator 记录混合隐私测试                 | partial | 尚无食欲变化等健康信息充分度策略；普通健康回答默认关闭。                                                |
| A-04 | 「输出专业、温和、简洁且可行动的回答」              | 结构化 answer、renderer、provider system instructions                                        | orchestrator mock/fallback 与安全模板测试     | partial | 缺中文质量黄金集、家庭原则冲突场景和人工验收。                                                          |
| A-05 | 「明确区分事实、来源和推断」                        | citation schema、allowed source ID post-validator                                            | contracts 与 unsafe model output 测试         | partial | 无检索层、来源类型/状态渲染和推断标签；回答 renderer 当前不展示 citation。                              |
| A-06 | 「仅执行白名单行动」/ 普通记录、关键过敏史          | 模型 advisory-only；确定性路径生成 record/review；application state 二次按本地 intent 白名单 | proposal 注入、orchestrator、runtime 测试     | partial | plan/reminder、隐私分享、关键事实正式变更均未实现；持久 service 的权限/确认校验仍待补齐。               |
| A-07 | 「不在无需行动时强行生成计划或记忆」                | 生成模型的所有写 proposal 被拒绝；只有明确本地 record intent 可应用确定性候选                | 模型 intent/action 注入负向测试               | done    | M0 行为完成；未来新增任何模型辅助 action 类型都必须重新通过策略评审。                                   |
| A-08 | 「支持自然语言纠错和操作撤销」/ 两个场景            | 只有 correction intent 识别                                                                  | 无业务对象修改/撤销测试                       | blocked | 需要记录版本、提醒状态和幂等撤销命令。                                                                  |
| A-09 | 「维持成员级多轮上下文」/ 两个场景                  | 成员隔离的静态 context fixture                                                               | 仅跨成员 private context 负向测试             | blocked | 无会话窗口、指代解析、过期判断或持久会话仓储。                                                          |
| A-10 | 「依赖失败时安全降级」/「主模型超时」               | provider timeout、schema validation、无伪造 fallback                                         | providers、safety、orchestrator 测试          | partial | 生成路径完成；检索、文件、网络等依赖失败分支尚未实现。                                                  |
| A-11 | 「支持情绪优先的家长对话」/ 两个场景                | emotion intent；伤害风险进入 safety；私人情绪不进入共享记录                                  | safety 和 mixed-private-record 测试           | partial | 普通照护压力的“先共情再减负”没有专门策略/黄金测试。                                                     |

### 2.6 尚未形成产品闭环的能力域

| 能力域                    | 当前可复用基础                                                                                                                              | 状态    | 未完成的 Requirement / Scenario 范围                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| child-profile-memory      | 共享日常事件 proposal、visibility/confirmation 合同、成员私有边界                                                                           | partial | 单活动宝宝、最小档案、事实/事件/阶段模型、来源版本、时效、纠正、查看与遗忘均未持久实现。                                            |
| document-ingestion        | file/image channel 合同、`OcrProvider`、Aliyun OCR 候选 adapter、synthetic report corpus                                                    | partial | adapter 不是管线：格式嗅探、不可变原件、对象存储、解析调度、字段置信度/溯源、冲突、异步重试和恶意文件隔离仍无产品闭环。             |
| parenting-knowledge       | citation contract、allowed source validator、family_steward review category                                                                 | partial | 资料态度、原则/方法卡、冲突、体系版本、检索优先级、网页快照和实践反馈均未实现。                                                     |
| care-plans-follow-up      | plan proposal 合同、创建前追问、出站幂等 ledger、主动消息默认关闭                                                                           | partial | 计划实体/步骤/责任人/确认、提醒调度、 consent、免打扰、渠道窗口、暂停恢复和复盘均未实现。                                           |
| management-center         | verified proof port、PG handoff/session、`__Host-` cookie、CSRF、撤权失效 API；`apps/web` 仅占位 README                                     | partial | 无真实微信 proof issuer 或 production API composition；无可运行 Web package，待办、上传、审核、时间线、成员、导出删除 UI 均未实现。 |
| privacy lifecycle         | 配置/API gates、日志 allowlist、household scope、外部身份字段保护、draft retention 文档                                                     | partial | 无关键健康字段保护、key rotation、RLS、私有对象授权、删除、导出、备份/恢复、完整数据清单；保留期限也未获家庭确认。                  |
| persistent async platform | loopback compose、0001–0008、PG service maintenance/audited repair、BullMQ ID-only retained states、cancellable transaction、bounded sender | partial | P1.2 八场景 live harness 已新增但本机 skip、GitHub CI 待运行；默认 worker 仍 fail-closed，network partition 与生产运维入口未完成。  |

## 3. P0–P5 后续路线

阶段出口以 `docs/product-architecture-roadmap.html` 为准。下表中的“阶段出口”均未通过；后续阶段不得用 mock 单测替代前置验收。

| 路线阶段        | 当前实现                                                                                                                                                                             | 阶段出口                                                                                                                            | 下一批可验证工作                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 基线**     | partial：TypeScript/CI、loopback compose、release gates、决策草案、安全 runner，以及覆盖语音数字/报告/冲突/私聊的 synthetic corpus 已建立。                                          | blocked：官方微信能力、provider 区域/保留、家庭保留策略和儿科专家验收均未确认；compose 也未作为 live 基础设施验证。                 | 为四项外部决策指定 owner/日期；完成官方账号能力 spike；批准数据分类/保留；由儿科专家审核并签署黄金集；在本地真实服务上验证迁移和恢复。                          |
| **P1 会话骨架** | partial：PG governance、durable ingress/outbox/delivery、`0008` 全局 maintenance/audited queue repair、retained terminal、cancellable PG、bounded sender 及 P1.2 live harness 已有。 | blocked：当前 live CI、默认 production composition、官方微信/status query、真实云调用、RLS/key rotation、network partition 均缺失。 | 先让当前 PostgreSQL/Redis live harness 在 GitHub 无 skip 通过并复核日志；再做 network partition、RLS/keyring；P0 通过后才做官方微信/云 synthetic smoke。        |
| **P2 宝宝档案** | blocked：只有 record/review proposal 与 CAS 审核基础，没有可信宝宝档案或资料管线。                                                                                                   | blocked：体检资料不能形成可追溯、已审核并可用于回答的档案。                                                                         | 实现单宝宝约束、fact/event/version/source schema；私有对象存储；PDF/DOCX/OCR pipeline；冲突检测；review repository/API；时间线与纠错。                          |
| **P3 育儿体系** | blocked：只有 citation 和审核合同，没有资料库、知识模型或检索。                                                                                                                      | blocked：回答不能稳定遵循已确认的家庭育儿体系。                                                                                     | 实现 document→principle/method candidate；家庭态度、冲突和版本发布；metadata-filtered retrieval；citation rendering/validation；受控权威网页快照。              |
| **P4 家庭行动** | partial：角色矩阵、邀请/绑定/会话的内存验收、私人边界、日常记录候选、review policy 和出站 ledger 已有。                                                                              | blocked：无持久多人协作、计划/提醒/主动回访闭环。                                                                                   | 将邀请/撤销接入持久会话与 Agent/worker；实现共享/私人 memory repositories、plan/reminder 状态机、负责人、consent、quiet hours、渠道窗口和 follow-up scheduler。 |
| **P5 私测上线** | partial：CI、strict TS、测试、静态 readiness、日志 allowlist 和默认关闭开关存在。                                                                                                    | blocked：真实家庭数据硬门槛未通过，高风险路径尚不可证明可恢复。                                                                     | 完成授权/删除/对象签名/日志扫描/压力测试；专家黄金回归；备份与恢复演练；监控告警、部署手册、官方 synthetic smoke；所有 hard blocker 通过后再申请家庭私测。      |

## 4. 当前阻断项

### 外部决策/验收阻断

1. **官方微信接入**：账号或应用类型、所有权和当前权限未提供；`docs/adr/wechat-adapter-selection.md` 仍为 blocked。
2. **提供者审批**：Aliyun NLS/OCR 候选 adapter 已实现但只做 injected transport/client 测试；任何外部 provider 都未获真实家庭数据的区域与保留批准，也没有 live 云调用或生产 composition。
3. **家庭数据保留**：`docs/data-retention-policy.md` 仍为 draft，删除期限、备份轮转和导出范围未确认。
4. **儿科安全验收**：工程合成集已建立，但审核人、专家审核后的黄金集、阈值和签署记录未建立；健康回答必须保持默认关闭。

### 内部工程阻断

1. durable bound/unbound PostgreSQL ingress、API port 和 service-only onboarding dispatcher 已实现，但 production index 没有组合真实 DB/protector/channel，默认 worker 仍 fail-closed。
2. transactional outbox/reconciliation、service-wide maintenance、audited queue repair、BullMQ adapter、可取消 PG transaction 和 bounded sender 已实现；P1.2 八场景 live harness 本机 skip、GitHub CI 待运行。没有官方 status lookup/明确未送达修复，`send_uncertain` 不得自动或手工盲重试。
3. PG identity governance/加密 lookup 已实现，但 `0003` 是空库 bootstrap-only；没有既有数据升级路径、真实 proof issuer、生产 API/Agent resolver 或 outbound authorization 接线。
4. `NodeAes256GcmFieldProtector` 是单密钥 prototype；没有 key ID/keyring/rotation，且 PostgreSQL RLS 与生产角色分离未实现。
5. Aliyun NLS/OCR adapter 只通过 injected transport/client 测试，未接媒体下载/私有对象存储、API/worker、字段置信度确认或 live synthetic cloud smoke。
6. review candidate 尚未事务化创建为 domain `ReviewItem`，CAS 状态机也未接 API、数据库与 audit outbox；儿科专家 review gate 仍为硬阻断。
7. 本机没有显式 PG/Redis URL，当前 recovery live suites 会 skip；GitHub PR #3 只通过较早的 `0007`/跨队列闭环。当前分支 service CI、network partition、对象存储和备份恢复仍未验证。`apps/web` 只有占位 README，没有可运行管理中心。

在以上外部与内部阻断解除前，仓库状态保持：**仅允许合成数据本地开发，不允许真实家庭数据，不允许真实微信外发，不允许开放普通健康回答。**
