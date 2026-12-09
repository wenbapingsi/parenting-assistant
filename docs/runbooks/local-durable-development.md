# 本地持久合成开发栈

> 历史手册，仅适用于 `pre-unification` 标签中的旧栈。现行后端见 [ADR-0003](../adr/0003-single-stack-ios-and-admin.md)。

## 定位与禁止事项

这个入口用于在一台开发机上长期运行合成文字链路：

```text
签名 Mock webhook
  → API / PostgreSQL transaction + outbox
  → Redis / BullMQ
  → conversation worker
  → PostgreSQL delivery outbox
  → authorized delivery worker
  → loopback Mock channel
```

它与 `apps/demo` 的内存体验台、P1.3/P1.4 的随机隔离 live harness、默认 production
入口相互独立。它只允许 development、固定合成家庭、Mock 渠道和 Mock provider；API、worker、
PostgreSQL、Redis 与 Mock channel 只连接无宿主接口/默认网关的 internal 网络。唯一同时连接普通
ingress bridge 的无凭据 TCP gateway 只代理五个固定目标，并将端口发布到 `127.0.0.1`。业务服务
不会直接获得公网出口，也不会连接真实微信、云 provider 或对象存储。普通智能/健康回答仍关闭，
worker 只发送固定的安全占位回复。

ingress bridge 会给 gateway 自身提供默认路由，因此它刻意不接收环境配置或任何 secret，并以只读
文件系统、non-root、无 Linux capabilities、固定目标映射运行。它只是本地开发入口，不是通用代理
或生产网络安全边界。

**禁止输入任何真实家庭、儿童、身份、医疗或渠道资料。** 不得把这个栈部署到公网、局域网或
生产环境，也不得将这里的固定本地 token/key 当作真实凭据。

## 前置条件

- Node.js `24.18.0` 与 npm 11；
- Docker Desktop 或兼容的 Docker Engine + Compose v2；
- 本机 `3000`、`3212`、`3213`、`5432`、`6379` 端口可用。

```bash
nvm use
node --version
npm --version
docker --version
docker compose version
npm ci --no-audit
```

`.env.example` 只是字段说明，仓库不会自动读取 `.env`。正常使用下方脚本时无需复制 `.env`，
脚本与 Compose 会注入固定的合成本地配置。

## 首次启动

```bash
npm run local:up
npm run local:status
```

`local:up` 会构建固定 Node 24 镜像，并按以下依赖顺序启动：

1. PostgreSQL/pgvector 健康；
2. `migrate` 在 session advisory lock 下校验 migration 名称与 SHA-256 checksum，只应用尚未应用的
   migration，并将 migration SQL 与 ledger row 原子提交；
3. `seed` 只在空的 foundation schema 创建版本化合成家庭、父母、孩子、两个 Mock binding 与字段
   key canary；重复执行只验证并返回 `already-current`；
4. API、worker 与 Mock channel 达到 readiness；
5. 无凭据 gateway 在上述服务健康后启动，独占五个 loopback 端口映射。

可访问的本地端点：

| 服务         | 端点                                 | 含义                                                             |
| ------------ | ------------------------------------ | ---------------------------------------------------------------- |
| API          | `http://127.0.0.1:3000/health/ready` | PostgreSQL、seed marker 与字段 key 可用                          |
| Worker       | `http://127.0.0.1:3212/health/ready` | PostgreSQL、Redis、两个 worker、maintenance 与 Mock channel 可用 |
| Mock channel | `http://127.0.0.1:3213/ready`        | 需 sink token；由 Compose/worker 验证摘要型渠道 ledger 可发送    |

这些端点不是产品 UI。要走查当前 M0 浏览器界面，另行运行 `npm run demo`；其数据不会进入这个
持久栈。

## 固定合成链路验收

服务全部 ready 后运行：

```bash
npm run local:smoke
```

该命令不接受自由文本。它只发送仓库内固定合成消息，等待一次异步 Mock 投递，再用相同签名回调
重放并确认没有第二次投递。成功输出只包含状态与计数，例如：

```json
{
  "operation": "smoke",
  "status": "ok",
  "firstDuplicate": false,
  "replayDuplicate": true,
  "deliveryAttemptsDelta": 1,
  "businessDeliveriesDelta": 1
}
```

Mock channel 只保留 delivery 次数、business key 数和正文 SHA-256 摘要；`/state` 需要独立的
operator token，send token 不能读取状态。服务日志和 smoke 输出都不包含消息正文、外部用户 ID、
数据库 URL、字段 key 或 token。

## 迁移、重启与停止

查看 migration ledger：

```bash
npm run local:migrations
```

重启 API 与 worker 并保留 PostgreSQL、Redis 和 Mock channel 状态：

```bash
npm run local:restart
npm run local:smoke
```

`local:restart` 只重启 API/worker；它不会重启 Mock channel。Mock channel 的摘要幂等 ledger 仅在
该进程内存中存活，执行 `local:down` 后再次 `local:up` 会清空该 ledger，即使 PostgreSQL/Redis
named volumes 仍保留。Compose 为应用进程保留 30 秒停机宽限，以便 worker 完成有界关闭；它仍
不能证明真实远端渠道的幂等账本持久性。

查看固定长度日志或服务状态：

```bash
npm run local:logs
npm run local:status
```

停止应用并保留 named volumes：

```bash
npm run local:down
```

再次执行 `npm run local:up` 会重新校验 migration checksum、seed canary 与完整合成 foundation，
不会重复创建家庭或清空历史消息。

正常操作不提供删除卷、`FLUSHDB`、`DROP DATABASE`、自动 down migration 或自动清库命令。若 seed
报告数据库含未知资料、migration checksum 漂移或字段 key 不匹配，应停止使用并审查实际目标，
不得通过删除数据或放宽校验来强行启动。

## 可选合成本地 key 覆盖

默认值是公开、仅用于合成数据的本地材料。若要覆盖，必须在首次 `local:up` 前统一导出，后续
`local:up` 与 `local:smoke` 使用相同值：

```bash
export PA_LOCAL_DURABLE_FIELD_KEY='<canonical 32-byte base64url>'
export PA_LOCAL_DURABLE_MOCK_SECRET='<local synthetic HMAC secret>'
export PA_LOCAL_DURABLE_SINK_TOKEN='<32-128 base64url>'
export PA_MOCK_CHANNEL_OPERATOR_TOKEN='<different 32-128 base64url>'
```

不要在已 seed 的卷上随意更换字段 key；canary 校验会按设计失败关闭。不得把这些值提交到仓库或
复用到测试/生产云环境。

## 当前验收状态与边界

代码、包级回归、TypeScript、lint、格式、仓库边界和 Compose 静态约束已实现。当前开发机已用
Docker Desktop 完成全栈 healthy、首次 smoke、API/worker restart 和第二次 smoke，验证了本地保留卷
下的重复启动与再次收发。GitHub CI 已增加独立 `local-durable-compose` job，但该新 job 尚未取得
提交后的首次绿色运行证据；在对应 Actions run 实际通过前，不把本机结果外推为 CI 验收完成。

该 CI 设计在每次重启前都会等待 smoke 完整收敛；它验证保留状态下的重复启动与再次收发，不验证
pending BullMQ job 跨 worker 崩溃恢复。后者仍由独立 P1.3 live harness 覆盖，且其 0-skip CI 证据
仍待取得。

即使该 CI job 通过，也只证明合成 Mock 的本地可重复开发栈，不代表：

- 官方微信或真实外发；
- 通用 Agent、普通健康回答或儿科安全审核完成；
- 管理中心或持久 Web UI；
- 真实 provider、语音、OCR、文档、对象存储或检索；
- production composition、RLS、密钥轮换、备份恢复或真实家庭发布门槛。
