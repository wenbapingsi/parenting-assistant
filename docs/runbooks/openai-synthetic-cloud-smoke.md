# OpenAI 固定合成语料云端烟测手册

> 历史手册，仅适用于 `pre-unification` 标签中的旧栈。现行后端见 [ADR-0003](../adr/0003-single-stack-ios-and-admin.md)。

更新日期：2026-08-25

适用范围：OpenAI Responses `gpt-5.4-mini-2026-03-17` 的单请求、固定公开合成语料
conformance smoke

证据状态：**隔离 profile 与人工工作流已定义，但 GitHub 保护控制尚不可用；真实 smoke 当前禁止运行**

生产状态：**禁止启用**

## 目的与非目标

本手册只验证代码固定的 OpenAI Responses adapter 能否在真实云端完成一次最小请求，并让结果依次
通过 strict structured output、本地 `evaluateSafety`（`healthAnswersEnabled: false`）和
post-generation validator。烟测不接收用户输入，也不连接 PostgreSQL、Redis、API、默认 worker、
微信、对象存储或任何家庭数据源。

它不是 `0011` durable generation 状态机的 live 集成测试，也不证明默认 composition、生产
readiness、provider 区域/数据驻留/保留审批、RLS `ENABLE/FORCE`、角色/grant、官方微信、普通健康
回答或真实家庭数据已经获准。`openai-default` / `provider_default` 仍只是代码内 attestation；
请求的 `store: false` 也不能替代 OpenAI Project/Organization 的独立数据保留控制。

**禁止把真实家庭、儿童、身份、医疗、聊天、文档或渠道资料放入 workflow input、环境变量、fixture、
日志、issue 或验收记录。**

## 当前外部阻断

2026-08-25 的只读 GitHub 审计确认：

- repository 当前是 private，必须继续保持 private；**不得把仓库公开作为取得保护功能的替代方案**；
- `openai-synthetic-smoke` Environment 尚不存在，读取返回 404；
- `main` branch protection 尚未建立，保护 API 在当前 GitHub 计划下返回 403；需要先升级到支持私有
  仓库完整 deployment protection 的方案。仅升级到 Pro/Team 不能证明 private repository 已具备
  required reviewer 与 prevent self-review 等全部门槛。

workflow 的 repository/protected-main 条件会在当前状态下 fail closed，因此不能形成真实请求授权。
在完成以下外部控制并保存日期、owner 与只读核对证据前，**不得创建 smoke secret、不得批准或发起
真实 workflow dispatch**：

1. 保持仓库 private。当前 GitHub Environment 路径的稳妥方案是转入 GitHub Enterprise Cloud
   organization；单独升级 Pro/Team 不是完整修复；
2. 为 `main` 建立 branch protection，并以只读 API/管理界面证据确认受保护状态；
3. 创建 `openai-synthetic-smoke` Environment，启用 required reviewer、禁止 self-review，并将
   deployment branch 限制为 protected branches only；
4. 再次只读核对 Environment protection rules 与 branch policy 均已生效，然后才可注入专用 Project
   secret、配置 kill/project-control variables 并申请首笔 campaign。

另一条可选路径是另行设计和实现外部、可审计的人工批准机制，但它必须在网络调用前把 reviewer、
commit/run/attempt/kill epoch 与单调用授权不可歧义地绑定，并经过新的安全/OpenSpec 评审。当前
workflow 没有实现该替代机制，不能据此运行。

缺少上述任一项都不是“待优化”，而是 smoke 的硬阻断。公开仓库不在允许的修复选项内。

## 一次审批、一笔 campaign、一次调用

唯一受支持的 live 入口是 GitHub Actions 中的 `openai-synthetic-smoke` 手工工作流。每次
`workflow_dispatch` 在受保护的 `openai-synthetic-smoke` GitHub Environment 中获得一次人工批准，
就定义一笔新的、最多一次网络调用的 campaign：

- campaign 绑定当前 `commit SHA`、`GITHUB_RUN_ID`、`GITHUB_RUN_ATTEMPT=1` 和审核过的正整数
  `kill epoch`；证据中的 campaign ID 必须能唯一对应这四个坐标；
- `GITHUB_RUN_ATTEMPT` 不是 `1` 时必须在网络调用前失败，因此 Actions 的 **Re-run jobs** 不是重试
  通道；
- 失败、取消、超时或结果不确定后，如确需再次验证，必须新建一次 `workflow_dispatch`，重新经过
  Environment 人工批准，并形成一笔新的 campaign；新的批准可能产生又一次真实调用；
- 单次 campaign 的一次调用额度一经进入网络边界即视为消耗。timeout、abort、runner 崩溃或没有
  receipt 都不能证明上游未收到请求，也不得在同一 campaign 内补发；
- 固定 concurrency 只防止两个 campaign 并行执行，不把不同 run 合并为全局 exactly-once 保证。

`PA_OPENAI_SYNTHETIC_SMOKE_KILL_SWITCH=armed` 与正整数 kill epoch 是新 campaign 的前置条件。
关闭开关或推进 kill epoch 用于阻止后续批准继续沿用旧授权状态；它不能撤回已跨过网络边界的请求。
紧急停止顺序是：取消尚未进入调用步骤的 workflow、关闭 Environment 授权、撤销专用 Project key，
然后以固定错误码记录结果；不得通过 rerun 探测请求是否计费。

## 固定请求边界

runner 必须从仓库代码读取唯一的 `SYNTHETIC_ADVISORY_FIXTURE_TEXT`，不接受 argv、stdin、文件、
workflow 自由文本或环境变量中的 prompt。请求合同固定包含：

- endpoint `https://api.openai.com/v1/responses`；
- model/model version `gpt-5.4-mini-2026-03-17`；
- policy `openai-responses-synthetic-only-v1` 与 `classification: synthetic`；
- `AdvisoryGenerationOutput` strict JSON Schema、固定 system instructions、prompt/schema version 和
  空的 `approvedFacts` 合成 context；
- `store: false`、`stream: false`、不启用任何 hosted tool；
- 最多 256 个输出 token、30 秒 deadline、最多一次 transport 调用，以及每 campaign 不超过
  10,000 micro-USD（0.01 USD）的代码预算；
- 固定请求/响应字节上限、可取消 fetch、无自动 provider retry 和净化后的固定错误码。

响应只有在模型/version、provider descriptor、usage、upstream request ID、strict schema、本地 safety
和 post-validator 全部匹配时才通过。拒答、incomplete、invalid schema、超预算、安全拒绝、timeout、
取消或不确定结果都必须以非零退出结束，且不得输出或保存生成正文。

## 首次运行前的人工控制

外部阻断解除后，在批准 Environment 前，reviewer 必须逐项确认：

1. workflow 运行的是受保护 `main` 上待验收的准确 commit，repository 为
   `wenbapingsi/parenting-assistant`，`GITHUB_RUN_ATTEMPT=1`；
2. Environment 启用了 required reviewer、禁止自行批准，并只允许受保护分支；
3. `OPENAI_SYNTHETIC_SMOKE_API_KEY` 来自独立、无家庭数据的 OpenAI Project/service account，
   只在最终 live step 注入；checkout、依赖安装、build、静态检查和测试均不得读取该 secret；
4. Project 的 model allowlist 只允许固定 snapshot，hosted tools 保持关闭，并配置低 request/token
   rate limit、spend alert 和 hard spend limit；CI 中不得放入 OpenAI Admin key；
5. Project/Organization retention 的实际设置已由有权限的 owner 单独核对并记录，但本次状态仍标记
   `unreviewed`，不据此批准任何家庭数据；
6. project-control attestation ID、kill switch、kill epoch 和输入的 approval ID 与本次评审一致；
7. 同一 commit 的无 secret `npm run check` 与 `npm run openspec:validate` 已通过。

OpenAI 官方 Projects API 将 Project data retention、model permissions、rate limits、service account、
spend alert 和 hard spend limit 作为彼此独立的项目控制；API key 或 `store: false` 本身不能证明这些
控制已经配置。

## 运行步骤

只有“当前外部阻断”全部解除并留证后才执行以下步骤：

1. 打开 GitHub Actions → **openai-synthetic-smoke** → **Run workflow**。
2. 选择受保护 `main`，输入精确 approval ID `openai-synthetic-smoke-v1`，不得提供任何 prompt。
3. Environment reviewer 对照上一节复核 commit、run ID、attempt、kill epoch 与 Project 控制，再批准
   这笔 campaign。
4. 等待 workflow 完成。不要使用 **Re-run jobs**；attempt 大于 1 应按设计在 fetch 前失败。
5. 只从 Actions run、Environment review 记录和净化后的 JSON receipt 收集证据。不得复制原始日志、
   provider body 或 secret 到 PR/issue。

本地执行 `npm run smoke:openai`、普通 PR/push CI、injected fetch 测试或只构建成功都不构成 live
证据。当前缺少 GitHub 保护控制时连真实 smoke 都不得运行；之后缺少 Environment 人工审批、实际
网络调用、`networkCallCount: 1` 或 `skipped: 0` 的绿色结果也不得记为通过。

## 允许保留的证据

成功 receipt 只能包含固定 schema 的非正文数据：

- `commitSha`、GitHub run URL/ID、`runAttempt: 1`、`killEpoch` 和唯一 `campaignId`；
- `profile`、精确 model、approval policy、price-book ID；
- 固定 `fixtureId`、`fixtureProvenance: public_repo_authored_synthetic`、审核日期与
  `fixtureSha256`；
- 序列化 request 的 `requestBodySha256`/`requestBodyBytes`，以及覆盖 endpoint、body digest、
  transport、provider、fixture、schema/version、预算与输出控制的 `requestContractSha256`；不得保存
  对应明文副本到 artifact；
- `requestCount: 1`、`networkCallCount: 1`、`skipped: 0`；
- input/output token、整数 micro-USD 估算、latency，以及 hash 后的 upstream request ID；
- `structuredOutput: passed`、`localSafety: passed`、`responseBodyLogged: false` 和最终 outcome；
- Environment reviewer/时间、project-control attestation、无 secret 完整门禁结果和日志扫描结论。

日志/artifact 扫描必须拒绝 API key 及显著变体、`Authorization`、fixture 明文、system instructions、
生成正文、完整 request/response JSON、原始 upstream request ID、家庭/成员/渠道标识和任意自由文本
provider 错误。失败路径只允许固定错误码；扫描未执行或发现禁值时，该 campaign 不形成可接受证据。

## 失败、取消与密钥处置

- 任一失败都停止该 campaign；不要 rerun、不要放宽模型/fixture/schema/safety/budget，也不要手工调用
  endpoint 来“确认”。
- fetch 开始后的 timeout、cancel 或 runner 丢失统一视为调用结果不确定；预算可能已消耗，且同一
  campaign 不再调用。
- 若要重新验证，先修复原因，再新建 workflow dispatch、重新批准新的 campaign，并清楚记录它可能
  产生第二笔调用。
- 若日志、artifact 或错误输出疑似包含 secret，立即关闭 Environment、撤销/轮换 Project key，保留
  固定事件时间与 run 坐标，不要转贴泄露内容。
- 不得向本 profile 添加数据库、队列、持久 campaign ledger、真实渠道或 production listener；任何
  这样的扩展都需要单独安全设计和 OpenSpec 评审。

## 结论口径

当前不得写成已有 live green。未来首次绿色证据只能写成：“固定公开合成 fixture 在指定 commit 的一次受保护 campaign 中完成一次
OpenAI Responses conformance smoke，并通过 strict schema 与本地二次 safety”。它不能写成：

- OpenAI 已获真实家庭数据审批或 `store: false` 等于零保留；
- endpoint/data residency 已批准；
- `0011` durable generation、fallback provider 或默认 production composition 已 live 验证；
- RLS、角色/grant、官方微信、儿科安全签署或家庭私测发布门槛已通过；
- tasks 6.8、7.2、7.7、14.1、14.3 或任何 15.x task 已完成。

官方参考：

- [GPT-5.4 mini model](https://developers.openai.com/api/docs/models/gpt-5.4-mini) 记录 Responses、
  Structured Outputs 和固定 snapshot `gpt-5.4-mini-2026-03-17`。
- [OpenAI Projects API](https://developers.openai.com/api/reference/typescript/resources/admin/subresources/organization/subresources/projects)
  记录独立的 Project retention、model permission、rate limit、service account、spend alert 和 hard
  spend limit 控制。
