# Parenting Assistant

一个面向单家庭、默认私密且安全优先的育儿助手。仓库当前处于**合成数据本地开发阶段**，不得接入真实家庭资料、真实微信外发或未经批准的外部模型服务。

## 权威来源

产品行为与验收标准以以下资料为准，代码与其冲突时应修正代码，而不是绕过规范：

1. [`openspec/changes/build-family-parenting-agent-mvp`](openspec/changes/build-family-parenting-agent-mvp/) 中的 proposal、design、specs 和 tasks。
2. [`docs/`](docs/) 中已接受的 ADR、发布门槛、数据保留草案、provider 矩阵、路线图和[实现追踪表](docs/implementation-traceability.md)。

`openspec/changes/build-family-parenting-agent-mvp/tasks.md` 是任务追踪来源；只有对应代码、测试和门槛证据齐全后，任务才可视为完成。

## 当前里程碑

当前已有一个可运行的 **M0：离线可信文字闭环（Mock WeChat）**，并正在其上推进 **P1 会话骨架的工程基座**：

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

这条可执行链路仍用于本地合成测试，核心业务状态以 in-memory 实现为主。API 已提供 mock webhook、liveness 和静态 readiness；worker 已有可注入的 ID-only job 应用与重试测试，但生产入口在真实数据库、队列和渠道 composition 缺失时会以 `WORKER_COMPOSITION_MISSING` 拒绝就绪。它不是官方微信集成，也不是可处理真实家庭数据的生产系统。

P1 当前新增的是可独立测试、尚未完成生产接线的基础切片：

- 渠道事件、能力、发送结果和 ID-only queue/outbox 使用 `packages/contracts` 的共享 Zod schema；mock webhook ingress 负责验签、标准化、快速确认和失败前不落库。
- `packages/db` 已有 PostgreSQL transactional outbox 的 `0002` 正反迁移、household/queue scoped claim、租约 fencing、重试/死信和幂等消费基座；两项 live PostgreSQL 测试在没有 `PA_DB_MIGRATION_TEST_URL` 时仍会跳过，且尚未连接 Redis 或 worker 生产 composition。
- 家庭初始化、受控邀请、渠道身份绑定、单次登录 handoff、短期管理会话、CSRF 和撤权失效已完成 domain/in-memory repository 与 Fastify API 验收切片；没有对应 PostgreSQL schema/repository，也没有接入真实微信身份签发、Agent identity resolver 或 Web 管理端。
- `SpeechProvider`、`OcrProvider` 及阿里云 NLS/OCR 候选适配器已经实现 fail-closed、超时、严格输出解析和净化错误测试；测试全部使用 injected transport/client，没有真实凭证、live 云调用或真实家庭数据审批，API/worker 也尚未组合这些适配器。
- 本地 compose 声明 PostgreSQL/pgvector、Redis 和私有 S3-compatible object storage，`packages/testkit` 提供语音关键数字、合成报告、知识冲突和多成员私聊语料；这些仅是合成本地开发资产，不是基础设施联通或恢复演练证据。

当前已覆盖的基础能力包括：

- 严格 Zod v4 边界：opaque UUIDv7、UTC、可见范围、确认状态、错误、分页、共享渠道事件/queue schema、Assist API 和版本化 `AgentDecision`。
- 安全优先编排：危险信号在身份和模型调用前处理，禁止诊断、处方调整和个性化儿童药量计算，依赖失败时保守回退。
- 家庭治理策略：`system_admin`、`family_steward`、`co_guardian`、`caregiver`，未知或已撤销成员默认拒绝，管理员不能越权查看他人私聊。
- 分级确认：普通日常记录可自动生效，关键健康事实、知识冲突、核心原则和重要计划需要家庭主理人审核，紧急安全响应不等待审核。
- 本地可靠性骨架：回调验签与双向重放窗口、入站/处理/行动/发送幂等、内存出站 lease，以及尚未接入运行进程的 PostgreSQL transactional outbox。

完整的 Requirement/Scenario 状态见 [`docs/implementation-traceability.md`](docs/implementation-traceability.md)，M0 安全复核及残余风险见 [`docs/security-review-m0.md`](docs/security-review-m0.md)。

## TypeScript monorepo

新的产品实现位于 `apps/` 和 `packages/`：

```text
apps/
  api/              Fastify mock webhook、liveness、readiness
  worker/           可注入 conversation job 应用与 fail-closed readiness

packages/
  contracts/        共享 Zod 合同与 API/Agent/channel 边界
  domain/           家庭授权、邀请/身份/会话治理、私聊边界、审核策略与 CAS 状态机
  safety/           本地安全规则、模板、分类回退、后置校验与审计
  channels/         共享 schema 运行时入口、Mock WeChat、入站 store、出站 ledger
  agent/            受控编排与离线可信文字运行时
  providers/        生成/ASR/OCR provider 端口、mock、阿里云候选适配器与 fail-closed 策略
  config/           类型化配置、功能开关与静态 readiness
  db/               UUIDv7/复合家庭约束迁移、事务、membership 与 transactional outbox 基座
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

启动本地进程：

```bash
npm run dev:api
npm run dev:worker
```

可选的本地 PostgreSQL/pgvector、Redis 和 S3-compatible object storage：

```bash
docker compose -f infra/compose/docker-compose.yml up -d
```

该 compose 使用本地开发凭证，只绑定 loopback；不得加载真实家庭数据。仓库当前只证明 compose 配置和初始化脚本存在并通过仓库检查，不据此宣称容器已启动、服务已连通或迁移已在真实 PostgreSQL 上执行。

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

当前集成基线为 28 个测试文件、247 项通过；另有 2 项需要 `PA_DB_MIGRATION_TEST_URL` 的真实 PostgreSQL 用例在本机明确跳过。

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
