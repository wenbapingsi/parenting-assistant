# Parenting Assistant

一个面向单家庭、默认私密且安全优先的育儿助手。仓库当前处于**合成数据本地开发阶段**，不得接入真实家庭资料、真实微信外发或未经批准的外部模型服务。

## 权威来源

产品行为与验收标准以以下资料为准，代码与其冲突时应修正代码，而不是绕过规范：

1. [`openspec/changes/build-family-parenting-agent-mvp`](openspec/changes/build-family-parenting-agent-mvp/) 中的 proposal、design、specs 和 tasks。
2. [`docs/`](docs/) 中已接受的 ADR、发布门槛、数据保留草案、provider 矩阵、路线图和[实现追踪表](docs/implementation-traceability.md)。

`openspec/changes/build-family-parenting-agent-mvp/tasks.md` 是任务追踪来源；只有对应代码、测试和门槛证据齐全后，任务才可视为完成。

## 当前里程碑

当前已有一个可运行的 **M0：离线可信文字闭环（Mock WeChat）**，并在其上完成了 **P1.1：合成数据持久文字闭环**、**P1.2：合成异步恢复/不确定发送处置**、**P1.3：持久合成 HTTP/整服务重启验收 composition** 与 **P1.4：webhook 拒绝审计/确认时限验收** 的代码切片：

```text
签名 Mock 回调
  → 标准化文字事件
  → 入站事件、授权消息和 outbox 幂等记录
  → 安全预检查
  → 身份、家庭范围和成员权限
  → 最小上下文与结构化 AgentDecision
  → 普通记录或家庭主理人审核候选
  → 出站 ledger、有限重试和幂等投递
```

P1.1 另有一条显式测试 composition：签名 Mock 回调在 PostgreSQL 中原子写入消息与 outbox，BullMQ 只接收 ID，事务型 processor 写入固定安全回复、outbound ledger 与 delivery outbox，独立 sender 在发送前重新校验成员、绑定、版本、渠道能力和窗口，再投递到幂等 Mock transport。默认 API/worker 入口在生产 composition 不完整时仍保持 fail-closed。这不是官方微信集成，也不是可处理真实家庭数据的生产系统。

P1.2 在此基础上加入 `0008` service-wide recovery 索引、PostgreSQL 权威的全局 publisher/reconciler、五种可信 BullMQ retained 状态、审计化三段 queue repair、可取消 PostgreSQL transaction，以及 transport/finalization/handler/lock/lease 的有界时序。queue receipt gap 与渠道 `send_uncertain` 严格分离：后者没有官方状态查询或明确未送达证据时绝不自动重发。操作边界见[异步恢复与发送结果不确定处置手册](docs/runbooks/async-recovery-and-uncertain-delivery.md)。

P1.3 新增一个与默认 production 入口分离、仅限 development/loopback/固定合成家庭的 API + worker composition，以及独立存活的 loopback sink。live harness 会走真实 HTTP → PostgreSQL → Redis/BullMQ → conversation/delivery workers → sink，在 PostgreSQL 确认入站后 `SIGKILL` API/worker 并重启，验证恢复后只发送一次；还会模拟“sink 已接受效果但不返回确认”，验证 `send_uncertain` 在 worker 再次重启后仍不盲重发，并扫描子进程日志中的 URL、密钥、身份与正文。

P1.4 在该验收边界内新增 `0009` service-only webhook 安全事件分钟聚合，只记录可信 `channel`/`adapter_id`、固定原因 `INVALID_SIGNATURE`/`REPLAY_WINDOW_EXCEEDED`/`INBOUND_EVENT_CONFLICT`、计数与数据库时间，不保存正文、外部身份、请求头或自由文本。API 只有在独立短事务提交该聚合后才返回原定的 401/409；记录失败或 1 秒超时统一返回固定 503，精确重复回调仍返回 202 且不产生安全事件。API webhook/readiness 现在只依赖 PostgreSQL 与字段保护，不连接或等待 Redis；Redis 仍由 worker 异步链路负责。live harness 还新增只启动 API、不启动 worker 的 5 次预热 + 25 次顺序采样，用 nearest-rank 断言完整 202 响应 p95 小于 1000ms，并验证所有 outbox 保持 `pending`、sink 为 0。实现和定向测试已完成，但本机未提供 PostgreSQL/Redis live URLs，新 live 场景仍会 skip；在完整 CI 获得该文件 **0 skip** 结果前，任务 5.2 与 5.8 都继续保持未完成。运行边界见[本地持久合成 HTTP 与整服务重启验收手册](docs/runbooks/persistent-synthetic-http-restart.md)。

P1.5 新增一个可保留卷的本地合成开发栈：受 checksum 与 session lock 管理的 migration ledger、幂等且会验证完整父母/宝宝/绑定/canary 的合成 seed、长驻 API/worker、摘要型 Mock channel、固定 ID-only queue namespace，以及非 root Node 24 应用镜像与 Compose overlay。`npm run local:up` 会按 migrate → seed → API/worker/channel 顺序启动，`npm run local:smoke` 以固定合成消息验证首次投递与 callback 重放去重，`local:restart` 保留 PostgreSQL/Redis 状态。本机 Docker 栈已达到 healthy，并通过 smoke、API/worker restart 与再次 smoke；新增 Compose CI job 仍没有 recorded first-green/0-skip 结果。这不是管理中心、production composition 或真实渠道。详见[本地持久合成开发栈手册](docs/runbooks/local-durable-development.md)。

第一阶段生产加固基础新增 `PAF2` 版本化字段 keyring、production-only keyring 配置门槛、transaction-local household scope 和数据库运行角色 baseline preflight。旧 `PAF1` 只能由一个显式 legacy key 读取，新密文按已认证 key ID 精确选 key；fingerprint key 不会随加密 key 自动切换。这些只是后续生产加固的前置条件：RLS/grants/外部 role bootstrap、role-separated pools、repository 全量迁移、managed KMS、旧密文重加密、fingerprint migration 与真实 non-owner 角色负向测试都还没有完成，真实数据仍禁止。

M0 另提供一个显式启用的本地合成体验台，方便在浏览器中走查已经实现的身份边界、安全分流、普通记录、关键健康审核候选与 Mock 投递。它只绑定 `127.0.0.1`，全部状态在内存中，重置或重启即清空；它不连接真实微信、云服务、PostgreSQL、Redis 或对象存储，也不是管理中心、P1 持久链路或任务 5.8 的验收证据。操作与场景见[本地合成 MVP 体验台手册](docs/runbooks/local-synthetic-mvp-demo.md)。

P1 当前已有以下可独立测试、尚未完成生产接线的基础切片：

- 渠道事件、能力、发送结果和 ID-only queue/outbox 使用 `packages/contracts` 的共享 Zod schema；mock webhook ingress 负责验签、标准化、快速确认和失败前不落库。
- `packages/db` 的 `0003` migration 与 `PgHouseholdGovernanceRepository` 已持久化家庭初始化、邀请、渠道绑定、单次 handoff、短期管理会话、撤权和最小审计；外部身份使用 context-bound 字段保护与 keyed fingerprint。`0003` 只允许空库 bootstrap，不是已有数据的通用升级路径。
- `0004` 与 `PgTextWebhookIngress` 已实现 durable bound/unbound 入站：已绑定身份在同一事务写入私聊消息、入站事件、outbox 和回调 receipt；未绑定身份只写回调 receipt 与加密 onboarding outbound ledger，不创建伪家庭。
- `0002`、`0005`、`0006` 与 outbox repositories 已覆盖事务写入、租约 fencing、发布不确定状态、published-but-unconsumed reconciliation、幂等消费和 durable consumer failure/operator repair 状态。
- `0008`、service maintenance 与 queue repair 已增加无需应用枚举家庭的有界全局 claim/reconciliation、retained failed terminal 语义及 PG intent → Redis exact observation/mutation → PG fenced finalization；repair 审计不保存正文、外部身份或异常原文。
- `0009` 与 `PgChannelWebhookSecurityEventRecorder` 已为非法签名、超出重放窗口和入站冲突提供 service-only 分钟聚合；API 在返回 401/409 前等待独立持久提交，记录失败或 1 秒超时统一返回 503，聚合不接收消息正文或回调身份。
- `0007`、`PgDeterministicReplyWriter`、`PgOutboundDeliveryRepository` 和 `PgOnboardingDeliveryRepository` 已实现可信 adapter route、加密目标、成员/绑定版本快照、`leased → sending` fencing、稳定幂等键、有限重试及 `send_uncertain` 终态；未知发送结果不会盲目重试。
- PostgreSQL transaction 接受 `AbortSignal`；取消中的活动 query 会使连接退出 pool 并释放 transaction lock，COMMIT 仍是线性化点。delivery 默认时序为 10 秒 transport、5 秒 finalization reserve、30 秒 handler、45 秒 Bull lock、60 秒 PG lease，开始 transport 前必须证明两个 deadline 都有足够余量。
- `packages/queue` 已实现按任务类别隔离的 BullMQ 队列、严格 ID-only job、稳定 outbox job ID、有限重试、安全失败摘要和有界关闭；PostgreSQL 仍是消费 receipt 和失败状态的权威来源。
- `@parenting-assistant/worker` 新增 deterministic safety/fallback processor、独立授权 delivery handler 和 service-only 固定模板 onboarding dispatcher；旧的直接投递实现只能从显式 legacy subpath 使用，默认生产入口仍因缺少真实 composition 而拒绝启动。
- API 已对 production webhook 和 household governance 路由实施静态配置、durability 与有界 runtime dependency gate；治理路由要求显式 PostgreSQL durability，并在数据库或字段保护探测失败时于业务服务之前返回固定 503。API webhook/readiness 不把 Redis 作为请求路径依赖；异步发布与消费由 worker 负责。
- `SpeechProvider`、`OcrProvider` 及阿里云 NLS/OCR 候选适配器已经实现 fail-closed、超时、严格输出解析和净化错误测试；测试全部使用 injected transport/client，没有真实凭证、live 云调用或真实家庭数据审批，API/worker 也尚未组合这些适配器。
- 本地 compose 声明 PostgreSQL/pgvector、Redis 和私有 S3-compatible object storage，`packages/testkit` 提供语音关键数字、合成报告、知识冲突和多成员私聊语料；这些仅是合成本地开发资产，不是基础设施联通或恢复演练证据。

[PR #4 CI run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) 已在 commit `48242e8` 上使用 PostgreSQL/pgvector 与 Redis services 通过完整 `npm run check`：53 个测试文件、541 个测试、0 skip。P1.2 runtime recovery 8 项、持久文字闭环 1 项、outbox repair 1 项、PG cancellation 1 项及 queue live 1 项均实际运行。这证明当时的合成故障切片的 service-CI 行为，不证明 production，也不包含后来新增的 P1.3/P1.4 完整 HTTP、整服务 restart、安全事件和 ACK p95 live 场景。当前仍没有这些新增 live 场景的 0-skip CI 证据、官方微信验证、真实阿里云调用、RLS/grants/生产数据库角色、完整托管密钥生命周期、production composition、network partition/备份恢复演练或儿科专家签署。上述任一缺口都不能由旧 CI 或当前实现推断完成。

当前已覆盖的基础能力包括：

- 严格 Zod v4 边界：opaque UUIDv7、UTC、可见范围、确认状态、错误、分页、共享渠道事件/queue schema、Assist API 和版本化 `AgentDecision`。
- 安全优先编排：危险信号在身份和模型调用前处理，禁止诊断、处方调整和个性化儿童药量计算，依赖失败时保守回退。
- 家庭治理策略：`system_admin`、`family_steward`、`co_guardian`、`caregiver`，未知或已撤销成员默认拒绝，管理员不能越权查看他人私聊。
- 分级确认：普通日常记录可自动生效，关键健康事实、知识冲突、核心原则和重要计划需要家庭主理人审核，紧急安全响应不等待审核。
- 本地可靠性骨架：回调验签与双向重放窗口、持久入站/治理 repositories、transactional outbox/reconciliation、BullMQ ID-only adapter、事务 conversation processor、独立授权 sender 与 service-only onboarding dispatcher。

完整的 Requirement/Scenario 状态见 [`docs/implementation-traceability.md`](docs/implementation-traceability.md)，M0 安全复核及残余风险见 [`docs/security-review-m0.md`](docs/security-review-m0.md)。

## TypeScript monorepo

新的产品实现位于 `apps/` 和 `packages/`：

```text
apps/
  api/              Fastify mock webhook、liveness/readiness、显式 P1.3/P1.4 合成持久入口
  demo/             仅 loopback 的 M0 合成内存产品体验台；不是管理中心
  local-ops/        本地持久 migration/status/seed 与固定合成 smoke CLI
  mock-channel/     loopback 摘要型 Mock 发送 ledger；不保存或返回正文
  worker/           默认安全事务 consumer、显式 P1.3 合成持久入口、fail-closed production readiness
  web/              管理中心占位目录；尚无可运行 Web package

packages/
  contracts/        共享 Zod 合同与 API/Agent/channel 边界
  domain/           家庭授权、邀请/身份/会话治理、私聊边界、审核策略与 CAS 状态机
  safety/           本地安全规则、模板、分类回退、后置校验与审计
  channels/         共享 schema 运行时入口、Mock WeChat、入站 store、出站 ledger
  agent/            受控编排与离线可信文字运行时
  providers/        生成/ASR/OCR provider 端口、mock、阿里云候选适配器与 fail-closed 策略
  config/           类型化配置、功能开关与静态 readiness
  db/               PostgreSQL 治理/入站、字段保护、outbox/recovery/repair、持久回复/发送与 webhook 安全聚合
  queue/            BullMQ ID-only 队列、retained 状态、审计 repair 和 PostgreSQL 事务消费组合
  observability/    隐私安全日志 allowlist
  testkit/          合成测试标识、语音/报告/冲突/私聊语料与 fixture
```

生产目标是 PostgreSQL 持久状态、Redis 协调和私有对象存储；当前 compose 仅供合成数据本地开发。架构决定详见 [`docs/adr/0001-typescript-monorepo-and-prototype-status.md`](docs/adr/0001-typescript-monorepo-and-prototype-status.md)。

## 本地环境

仓库固定使用 Node.js `24.18.0` 和 npm 11：

```bash
nvm use
node --version
npm --version
npm ci
```

期望版本范围也记录在 `.node-version`、`.nvmrc` 和 `package.json#engines`。不要使用 Python 环境安装新的产品依赖。

无需 Docker 或外部凭证即可启动本地 M0 产品功能走查：

```bash
npm run demo
```

随后打开 `http://127.0.0.1:3210`。页面和进程只允许合成内容，**请勿输入任何真实家庭、儿童、身份或医疗资料**。按 `Ctrl+C` 停止；页面重置或进程重启都会清空全部体验状态。该入口强制使用 development、Mock provider/渠道与关闭的普通健康回答，不能用于局域网共享或生产部署。

开发 API/worker 入口仍可分别启动，但默认生产 composition 不完整时会保持 fail-closed：

```bash
npm run dev:api
npm run dev:worker
```

可选的本地 PostgreSQL/pgvector、Redis 和 S3-compatible object storage：

```bash
docker compose -f infra/compose/docker-compose.yml up -d
```

该 compose 使用公开的本地开发凭证，只绑定 loopback；不得加载真实家庭数据。本机已验证容器 healthy、固定 smoke 和 API/worker restart，但这只是合成开发证据，不代表 Compose CI 已首绿，也不代表云部署、备份恢复、真实渠道或 production 安全配置完成。

若要启动可跨重启保留消息与队列状态的合成 API/worker/Mock channel 栈：

```bash
npm run local:up
npm run local:status
npm run local:smoke
```

重启应用进程使用 `npm run local:restart`；停止并保留卷使用 `npm run local:down`。这个入口没有
持久 Web UI，也不接受自由 smoke 文本；不要把它与上面的内存体验台或 production 部署混为一谈。
完整操作、安全边界和故障处置见[本地持久合成开发栈手册](docs/runbooks/local-durable-development.md)。

P1.3/P1.4 持久合成验收不是浏览器体验入口。它要求先构建，再由 live test 自动创建隔离 schema/queue namespace、运行 API-only ACK 场景或启动 API/worker/sink、执行 `SIGKILL`/重启、检查安全聚合、p95、`send_uncertain` 和清理；不要手工把 persistent synthetic 入口接到现有数据。完整命令与证据口径见[验收手册](docs/runbooks/persistent-synthetic-http-restart.md)。

## 验证命令

提交前运行完整检查：

```bash
npm run check
```

它依次执行仓库敏感文件与跨层边界检查、TypeScript project-reference 检查、ESLint、构建与 Vitest，以及 OpenSpec strict validation。也可以单独运行：

```bash
npm run check:repository
npm run typecheck
npm run lint
npm test
npm run format:check
npm run openspec:validate
npm run golden:report --workspace @parenting-assistant/safety
```

测试通过只证明合成/mock 边界内的行为，不替代官方渠道 smoke test、真实数据库恢复演练或儿科专家验收。

常规测试使用合成数据、mock/injected transport、fake Redis client 或 SQL mock。只有显式提供 `PA_DB_MIGRATION_TEST_URL` 和 `PA_REDIS_TEST_URL` 才会运行对应 live PostgreSQL/Redis 套件；没有这些变量的普通通过结果不得写成真实基础设施证据。P1.3/P1.4 验收还会从 `dist` 启动子进程；`npm run test:persistent-synthetic` 会先构建再运行。安全事件与 ACK p95 场景已经实现，但存在 skip 的结果仍不能关闭任务 5.2 或 5.8。

`npm run release:check` 是单独的真实家庭发布门槛；当前会因为儿科黄金集仍为 `pending` 而有意失败，不能用日常 CI 通过替代。

## 默认关闭的高风险能力

以下能力保持默认关闭：

- 真实微信外发
- 确定性安全分流和边界提示之外的普通健康回答
- 主动消息与提醒
- 语音和 ASR
- OCR
- 权威网络检索

不得通过修改环境默认值、伪造 verification 状态或使用非官方个人微信自动化来绕过门槛。具体规则见 [`docs/release-gates.md`](docs/release-gates.md)。

## 真实家庭数据的外部阻塞

在以下事项全部有责任人、日期和可复核证据前，仓库只能使用合成数据：

1. **真实微信**：确认官方账号/应用类型、权限、签名/加密、回复窗口、媒体限制和回执，并完成官方合成 smoke test。
2. **外部供应商**：阿里云 NLS/OCR 候选代码已通过 injected transport 测试，但仍须为生成、Embedding、ASR、OCR 和网络检索批准部署区域、数据保留、超时与失败行为，并完成无真实家庭数据的 live smoke 后才能组合。
3. **家庭保留策略**：家庭确认各类数据的保留时间、删除期限、备份轮转和导出范围。
4. **儿科安全审核**：指定合格审核人，建立黄金用例和发布阈值，所有紧急与禁止药量场景通过。
5. **生产数据与异步链路**：完成 RLS/grants/外部角色 bootstrap 与 role-separated pools，把 repositories 迁移到 scoped transaction，接入 managed KMS 并完成重加密/fingerprint migration，建立默认 production composition，并通过 PostgreSQL/Redis 重启、网络分区、发送结果不确定与 operator repair 演练。

当前状态分别记录在：

- [`docs/adr/wechat-adapter-selection.md`](docs/adr/wechat-adapter-selection.md)
- [`docs/provider-matrix.md`](docs/provider-matrix.md)
- [`docs/data-retention-policy.md`](docs/data-retention-policy.md)
- [`docs/release-gates.md`](docs/release-gates.md)

## 旧 Python 原型

根目录的 `app/`、`main.py`、`tests/`、`requirements.txt` 和 JSON `data/` 属于收到项目时的历史 FastAPI 原型，仅作历史归档；它不作为新实现的架构、合同、业务行为或测试预期来源。它缺少生产所需的认证、家庭范围、安全控制面、可靠持久化和异步消息 ledger：

- 不得部署或对外暴露；
- 不得写入真实家庭数据；
- 新功能不得继续在该原型上扩展；
- 是否移动或删除只作为独立归档决策处理，不影响新架构的实现进度。

所有新的产品开发都应进入 TypeScript monorepo。
