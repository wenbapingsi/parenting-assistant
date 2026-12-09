# 本地持久合成 HTTP、webhook 安全审计与整服务重启验收手册

> 历史手册，仅适用于 `pre-unification` 标签中的旧栈。现行后端见 [ADR-0003](../adr/0003-single-stack-ios-and-admin.md)。

更新日期：2026-08-20

适用范围：P1.3/P1.4 合成数据、Mock 文字渠道、PostgreSQL/Redis 持久链路验收

证据状态：**实现及本机 Docker 0-skip 执行已完成，等待 GitHub CI 留档**

生产状态：**禁止启用**

## 目的与边界

本手册验证一条独立、显式启用的开发期验收 composition：

```text
签名 Mock HTTP webhook
  → PostgreSQL 入站消息、事件、callback receipt 与 conversation outbox
  → API 在 PostgreSQL commit 后立即返回 202（不等待 Redis/worker）
  → Redis/BullMQ ID-only conversation job
  → deterministic safety/fallback worker
  → PostgreSQL reply、outbound ledger 与 delivery outbox
  → Redis/BullMQ ID-only delivery job
  → 独立授权 sender
  → 仅 loopback 的幂等合成 sink
```

验收程序包含两个相互隔离的场景：ACK 场景只启动 API（不启动 worker），对 5 次预热后的
25 个顺序、唯一回调测量完整 202 响应；恢复场景启动独立 API、worker 和 sink 子进程，并在
持久写入后对 API/worker 执行 `SIGKILL`、重新启动服务，再验证安全事件、恢复、重复回调和未知
发送结果。sink 在第一次 API/worker 重启期间保持运行，从而能观察跨进程重复业务投递。

无效签名、超出重放窗口和同 ID/异内容冲突不创建业务入站记录，但会由 `0009` 在独立短事务中
写入 service-only 分钟聚合。API 必须等待该事务提交后才返回 401/409；记录失败或超过 1 秒时
统一返回固定 503。精确重复回调是合法幂等路径，返回 202 且不增加安全事件。

这不是官方微信、生产 composition、真实云 provider、真实家庭数据审批或 P1 阶段出口。
`apps/demo` 仍是完全独立的 M0 内存体验台：它不连接 PostgreSQL/Redis，重启即清空，且
`PA_LOCAL_DEMO` 与 `PA_PERSISTENT_SYNTHETIC` 不得同时启用。

## 强制安全边界

- 只允许 `NODE_ENV=development` 和显式 `PA_PERSISTENT_SYNTHETIC=true`；production、test
  runtime、未启用 flag 或同时启用 M0 demo 均在创建资源/监听端口前失败关闭。
- PostgreSQL、Redis、API、worker 与 sink 必须使用字面量 `127.0.0.1` 和显式端口；不得使用
  局域网、容器公网映射、远程数据库或托管 Redis。
- 数据库必须是测试者有权创建/删除 schema 的本地合成实例。harness 每次创建随机
  `pa_service_*` schema、只在其中运行迁移，并写入固定版本 marker、唯一合成家庭及字段加密
  canary；API/worker 自身不运行迁移。marker、唯一家庭或 canary 不匹配时拒绝启动。
- Redis 使用随机 queue namespace/key prefix；job 只携带 household/outbox ID。不得将本套件
  指向共享、生产或包含真实数据的 Redis。
- API webhook/readiness 只创建和探测 PostgreSQL/字段保护资源，不创建、连接或等待 Redis。
  Redis/BullMQ 仅属于 worker 的异步发布/消费路径；Redis 故障不得改变已提交回调的 ACK 路径。
- `channel_webhook_security_events` 只允许可信 channel/adapter、固定原因码、数据库时间和分钟计数。
  禁止把正文、请求头、签名、nonce、IP、external event/user ID、fingerprint 或自由文本写入该表。
- generation、ASR、OCR 和 channel adapter 都必须是 Mock；真实外发、普通健康回答、主动消息、
  语音、OCR、网络检索以及所有 provider approval flag 必须关闭。外部 provider/对象存储凭证
  存在时也会拒绝组合。
- 所有输入必须是仓库生成的合成 fixture。不得手工替换成真实家庭、儿童、身份、医疗或联系信息。

## 前置条件

1. Node.js `24.18.0` 与 npm 11。
2. 可用的本地 Docker/兼容容器运行时，或等价的 loopback PostgreSQL 17 + pgvector 与 Redis。
3. 工作区依赖已通过 `npm ci --no-audit` 安装。
4. 本地数据库和 Redis 中不得包含真实资料；建议使用仓库的专用开发 compose。

对象存储不会进入本验收链路，无需为它提供访问凭证。

## 运行验收

启动本地依赖：

```bash
docker compose -f infra/compose/docker-compose.yml up -d postgres redis
```

使用专用命令（它会先构建 `dist`）并显式提供 live-test URL，运行唯一的整服务验收文件：

```bash
PA_DB_MIGRATION_TEST_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting' \
PA_REDIS_TEST_URL='redis://127.0.0.1:6379' \
npm run test:persistent-synthetic
```

不要直接启动 `persistent-synthetic-index.js` 来代替验收。测试 harness 负责随机 schema、迁移、
marker/canary、临时密钥、随机 loopback 端口、独立 sink、进程信号、断言与精确清理；缺少这些
步骤的手工启动不能形成任务证据。

形成合并证据时还必须在相同 live URLs 下运行完整门禁：

```bash
PA_DB_MIGRATION_TEST_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting' \
PA_REDIS_TEST_URL='redis://127.0.0.1:6379' \
npm run check
```

若没有同时设置两个 URL，live 文件会被 Vitest 跳过。ACK 场景虽然不启动 worker、API 也不依赖
Redis，但它与整服务场景共用同一受控 live harness 和证据门槛，因此仍要求两个 URL。普通绿色
测试、只构建成功或输出中存在 skip 都不能记作 P1.3/P1.4 live 证据。

## API-only ACK 验收场景

| 顺序 | 行为                                | 必须观察到的结果                                                                                                                                     |
| ---- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 启动独立 sink 与 API，不启动 worker | API ready；Redis 不进入 API resource/probe；sink 初始计数为 0                                                                                        |
| 2    | 发送 5 个顺序、唯一的预热回调       | 每个完整响应均为 HTTP 202、`duplicate=false`；预热样本不进入百分位计算                                                                               |
| 3    | 发送 25 个顺序、唯一的测量回调      | 使用单调时钟从请求发送前量到完整 202 JSON 已解析；nearest-rank p95（排序后第 24 个样本）小于 1000ms                                                  |
| 4    | 查询 PostgreSQL 与 sink             | 30 组 callback receipt/message/event/conversation outbox 均已提交；所有 conversation outbox 保持 `pending`；安全聚合为空；sink attempt/effect 均为 0 |

这个场景证明的是合成 Mock webhook 在正常本地依赖条件下的 5.2 ACK 一致性和与 worker 的解耦，
不是容量、并发、队列 backpressure、文字/语音/文档路径报告，也不能关闭任务 15.4。

## 整服务恢复验收场景

| 顺序 | 故障/行为                                              | 必须观察到的结果                                                                                                                                   |
| ---- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 启动独立 sink、API 与 maintenance paused worker        | 所有 listener 仅绑定随机 loopback 端口；API ready，worker 明确处于 paused                                                                          |
| 2    | 发送无效签名和过期签名请求                             | 各返回固定 HTTP 401；业务 callback receipt、入站事件、入站消息与 outbox 都保持 0；安全聚合分别记录 `INVALID_SIGNATURE` 与 `REPLAY_WINDOW_EXCEEDED` |
| 3    | 发送有效签名普通文字，worker 仍 paused                 | HTTP 202 只在 PostgreSQL 原子持久化后返回；入站四类记录各 1，conversation outbox 为 `pending`                                                      |
| 4    | 使用同一外部事件 ID 发送不同正文                       | 在 `INBOUND_EVENT_CONFLICT` 安全聚合提交后返回 HTTP 409；既有业务持久记录不改变                                                                    |
| 5    | 对 API 与 paused worker 执行 `SIGKILL`，sink 保持存活  | 子进程确实因 `SIGKILL` 退出；PostgreSQL 中已确认的入站状态仍保留                                                                                   |
| 6    | 重启 API，并以 running mode 重启 worker                | publisher/reconciler 恢复原 ID-only job；回复最终 `delivered`；sink 只观察到 1 次 attempt/1 次业务效果，正文 SHA-256 精确匹配固定安全模板          |
| 7    | 重放第 3 步的同一签名回调                              | HTTP 202 且 `duplicate=true`、返回相同 inbound event ID；业务计数、安全聚合和 sink 调用均不增加                                                    |
| 8    | 将 sink 切换为“已接受业务效果但不返回确认”并发送新事件 | transport 超时后 PostgreSQL 收敛为 `send_uncertain`；sink 已记录该业务效果                                                                         |
| 9    | 再次 `SIGKILL` running worker 并启动新 worker          | exact retained delivery job 最终为 `completed`；若 kill 留下 active job，则覆盖 Bull stalled recovery；`send_uncertain` 保持终态，sink 调用不增加  |
| 10   | 健康空闲状态下以 `SIGTERM` 正常停止并清理              | API/worker/sink 在 harness 的 child deadline 内退出；只清理本次随机 queue 与 schema；日志披露扫描通过                                              |

`send_uncertain` 的操作语义继续以[异步恢复与发送结果不确定处置手册](async-recovery-and-uncertain-delivery.md)
为准。timeout、abort、确认缺口或 worker 重启都不是“明确未送达”证据，queue receipt repair 也
不得用于重发该消息。

## 日志披露扫描

harness 对每个子进程的 stdout/stderr 设置总量上限，并在清理阶段扫描以下禁止值：

- PostgreSQL/Redis 完整 URL、host、数据库密码；
- 字段加密 key、Mock webhook secret、sink send/control token 与 sink URL；
- API/worker loopback URL；
- 固定合成 account ID、external user ID；
- 无效、过期、正常、冲突和 uncertain 场景的消息正文。

任一禁止值出现或日志超过上限都会使验收失败。这个定向扫描只覆盖 P1.3 子进程，不能替代
仓库仍未完成的全 CI artifact/log、数据库诊断、queue/provider 和生产可观测性扫描门槛。

## 清理与失败处置

正常或断言失败时，harness 都会尝试按反序停止子进程、只 obliterate 本次随机 namespace 的
BullMQ queues，并删除本次随机 schema。它不会执行 `FLUSHDB`、删除整个数据库、删除 Docker
volume 或修改 production 数据。

若清理报告失败：

1. 停止继续运行该套件并保留固定错误类别；
2. 确认 URL 指向专用 loopback 合成实例；
3. 不要用 `FLUSHDB`、`DROP DATABASE`、删除 volume 或宽泛通配清理来重试；
4. 先审查本次随机 schema/namespace 边界，再单独修复 harness 或测试实例。

不得把连接串、secret、消息正文、外部用户标识或原始子进程日志粘贴到 issue、PR 或验收记录。

## 证据记录与结论口径

允许记录：commit/PR、CI run、Node/npm 版本、固定测试文件名、通过/失败/skip 数、随机 schema/
namespace 的非敏感后缀、状态和计数器、固定错误码。

任务 5.2 与 5.8 当前都保持未勾选。P1.3/P1.4 的安全聚合、API 提交顺序、Redis 解耦和 ACK
定量场景已经实现，并于 2026-08-24 在本机 Docker PostgreSQL/Redis 上随完整
`npm run check` 实际运行：81 个测试文件、854 个测试、0 skip。该本机结果尚无可引用的
GitHub CI run；必须在 CI 中再次确认本文件实际运行且为 0 skip，才可重新评估 5.2/5.8。
通过结果只能证明“合成 Mock webhook
安全事件与 ACK 一致性”以及“合成 Mock HTTP→PG→Redis→worker→loopback sink 的整服务重启
验收”，不得写成任务 15.4 完整性能报告、“production 可用”“官方微信完成”“P1 出口通过”
或“允许导入真实家庭资料”。
