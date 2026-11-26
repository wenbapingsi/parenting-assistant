# 异步恢复与发送结果不确定处置手册

> 历史手册，仅适用于 `pre-unification` 标签中的微信异步投递链路。现行后端见 [ADR-0003](../adr/0003-single-stack-ios-and-admin.md)。

更新日期：2026-08-17

适用范围：P1.2 合成数据 PostgreSQL/Redis/Mock 渠道演练

生产状态：**禁止启用**

本手册描述两个必须分开的故障域：

1. PostgreSQL outbox 与 Redis/BullMQ 之间的队列接收/消费回执缺口；
2. 渠道 transport 可能已经产生外部发送效果，但本地没有可信结果的 `send_uncertain`。

`0008_runtime_recovery_and_operator_repairs`、service-wide maintenance 和审计化 queue repair 只处理第一个故障域。它们不得用于清除、重置或重发第二个故障域中的消息。当前没有经过验证的官方微信状态查询，也没有“明确未送达 + 当前发送授权重新校验”的批准修复路径，因此 `send_uncertain` 只能保持未知、记录并停止自动发送。

## 不变量与权限边界

- PostgreSQL 是 outbox、消费 receipt、consumer failure、delivery 状态和 repair 审计的权威来源；Redis 只是可丢失的协调层。
- Redis job 只携带 `householdId` 与 `outboxEventId`，稳定 `jobId` 等于 outbox ID；不得放入消息正文、外部用户标识、文件名或 provider 错误。
- service recovery 使用全局的有界索引、PostgreSQL server clock、`FOR UPDATE SKIP LOCKED` 和随机 fencing token；不得先在应用内枚举家庭。
- repair 必须匹配同一 `household_id + outbox_event_id + queue_name + event_name + consumer_name`。ID、route、payload 或计数器不一致时 fail closed。
- 禁止直接手改 outbox、consumer failure、repair、outbound message 或 delivery attempt 表。当前没有面向生产操作员的 CLI/UI；代码级 repair 入口仅供隔离合成演练。
- 禁止 `FLUSHDB`、清空共享 Redis 或在非随机 namespace 上运行故障演练。所有测试只允许随机 schema/queue namespace，并在清理前验证边界。
- 默认 production worker、真实微信外发、主动消息、健康回答、语音和 OCR 继续 fail-closed。

## 自动恢复矩阵

| 故障切点                                              | PostgreSQL/Redis 可见事实                          | 允许的自动动作                                                                                          | 收敛目标                          | 禁止动作                                       |
| ----------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------- |
| 发布前或 Redis 接收前 publisher 退出                  | outbox 的 `publish` lease 过期；Redis 无 exact job | lease 转为 `publish_uncertain`，按原 stable job ID 重新发布                                             | `published` 或继续保持发布不确定  | 创建新业务 ID、跳过 exact-route 校验           |
| Redis 已接收，PG `markPublished` 前退出               | lease 过期；Redis 有 exact retained job            | 重新检查 retained job；runnable/completed 视为已接收，failed 进入 durable terminal                      | PG 收敛为已发布或 durable failure | 把 retained failed 当作成功 duplicate          |
| PG 已 `published`，Redis job 丢失且无 receipt/failure | grace 后无消费 receipt                             | service reconciler 以同一 stable job ID 重建；达到 reconciliation 上限后标记 `CONSUMER_RECEIPT_MISSING` | 一次 receipt、一次 domain effect  | 重置业务幂等键或消费 attempt 历史              |
| PG 已 `published`，Redis 有 exact retained job        | 无 receipt；存在可信 retained state                | 根据下表记录 runnable/completed/failed；未知状态 fail closed                                            | 保留现有工作或 durable terminal   | 盲目再入队                                     |
| 已有 durable consumer failure，Redis job 丢失         | PG 保存原 `attempt_count/max_attempts`             | 只走审计 repair 的 `terminalize`；保持原物理预算                                                        | `QUEUE_REPAIR_TERMINAL` / `dead`  | 按当前较小/较大部署策略重置 attempt 或重建 job |
| PG transaction 收到取消                               | query 尚未 COMMIT                                  | 中止活动 query、断开不可复用连接并 rollback；COMMIT 是线性化点                                          | 无悬挂 transaction/lock           | 在未知 transaction 结果上继续副作用            |
| delivery transport 超时、abort、无效结果或确认缺口    | 外部效果无法证明                                   | 有界 finalization 写入 `send_uncertain`；若进程退出则过期 `sending` lease 收敛为相同状态                | 未知终态被持久化且不再自动发送    | 把 timeout/lease expiry 推断为“未发送”并重试   |

## Redis retained job 语义

BullMQ 的五种可信 retained 状态与 `unknown`/`absent` 分开处理：

| 观察        | 含义与动作                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `waiting`   | exact job 可运行；视为已接收，不重复 add                                                                |
| `delayed`   | exact job 已延后；视为已接收，不重复 add                                                                |
| `active`    | exact job 正在处理；视为已接收，不抢占、不重复 add                                                      |
| `completed` | exact job 已完成；视为 duplicate/已接收，等待或确认 PG receipt                                          |
| `failed`    | terminal consumption failure；不得算 duplicate，先持久化 fixed-category dead failure，再按审计流程收敛  |
| `unknown`   | Redis 状态读取失败或非 allowlist 状态；结果不可信，fail closed，进入 `manual_review`/发布不确定，不重建 |
| `absent`    | 没有 exact job；只有无 durable failure 的 receipt gap 才可在 prepared repair 下按原 ID 重建             |

任何 retained job 的 ID、name、ID-only payload、`attemptsMade` 或 immutable `opts.attempts` 不满足合同，都不是可恢复证据。

## PG/Redis receipt gap 的审计化三段 repair

repair 是一个有 fencing 的三段 saga，不在数据库 transaction 内访问 Redis：

1. **PG prepare 并提交意图**：锁定 exact route，复查 receipt 与 durable failure，写入 `outbox_operator_repairs`。无 failure 时策略为 `requeue_if_absent`；已有 failure 时策略固定为 `terminalize`。actor/owner 只能是 `system:recovery-worker`，记录不含正文、外部 ID 或自由文本。
2. **Redis inspect/mutate**：只检查 canonical stable job。只有策略为 `requeue_if_absent`、观察为 `absent` 且 repair lease 未过期时才允许 add；failed、unknown、route conflict 都不得自动重建。
3. **PG fenced finalize**：用原 repair token、route 和 server-clock lease 提交观察。并发消费 receipt 优先；runnable 状态记为 `observed_runnable`；成功重建记为 `requeued`；failed 或“已有 durable failure + absent”记为 `terminalized`；其余为 `manual_review`。

若进程在 Redis add 后、PG finalize 前退出，重放同一 request 会重新检查 exact retained job，而不是创建第二个 job。repair lease 过期、token 丢失、route 漂移或状态未知时不得绕过 fencing。

## `send_uncertain` 处置

当前允许的操作只有：

1. 保留 `send_uncertain` 和固定的隐私安全错误分类；
2. 暂停该消息的任何自动重发；
3. 保持真实外发 kill switch 关闭；
4. 记录需要未来官方渠道能力验证的待办，不把用户口述或 Redis/lease 状态当作渠道事实。

当前**不允许**：

- 直接将状态改成 delivered/failed/pending；
- 删除 attempt 后重新发送；
- 以 timeout、abort、进程退出或 lease 过期作为“明确未送达”证据；
- 使用本手册的 queue receipt repair 重发渠道消息；
- 在缺少官方状态查询的情况下由操作员凭经验选择终态。

未来只有满足两类之一才可通过新的、单独审批的产品能力修复：可信官方状态查询确定终态；或官方证据明确证明未送达，同时重新校验当前成员、绑定、版本、adapter route、窗口、能力、kill switch 与稳定幂等键后显式创建新 attempt。

## 合成故障演练与证据

运行前确认只使用合成 fixture，并显式提供隔离测试服务：

```bash
npm run build

PA_DB_MIGRATION_TEST_URL='postgresql://…/test' \
PA_REDIS_TEST_URL='redis://…/test-db' \
npm test --workspace @parenting-assistant/worker -- runtime-recovery.live.test.ts
```

live harness 覆盖独立 child process `SIGKILL`、Redis add/PG ack 缺口、Redis job 丢失后的 reconciliation、retained failed、旧 4/5 failure 在当前 3-attempt 策略下的 terminalization、absent receipt-gap repair 及 add-before-finalize 重放等合成场景。PR #4 [CI run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) 已在 commit `48242e8` 的 PostgreSQL/pgvector 与 Redis services 上通过完整门禁：53 个测试文件、541 个测试、0 skip；runtime recovery 8 项、persistent loop 1 项、outbox repair 1 项、PG cancellation 1 项和 queue live 1 项均实际运行。这是 P1.2 合成 restart/repair 证据，不是完整 HTTP webhook、整个服务 restart 或 production 证据。后来新增的 P1.3 完整 HTTP/整服务 restart harness 见[本地持久合成验收手册](persistent-synthetic-http-restart.md)；其实现已完成，但尚无 0-skip CI 证据，不能回溯扩张本次 PR #4 结论。

证据包只能包含：commit/PR、CI run、固定测试名、schema/namespace 随机标识、状态/计数器和无敏感内容的机器码。不得保存连接串、Redis key 内容、消息正文、外部用户 ID 或原始异常。

## Kill switch、回滚与升级限制

- 演练异常时停止 recovery/repair worker，保持默认 production worker 与所有真实外发开关关闭；不要尝试更强的清理或手改数据库。
- 应用回滚只能回到与 `0008` schema 兼容的版本。`0008` down migration 会在存在 repair 记录、`QUEUE_REPAIR_TERMINAL` 或活动 reconciliation lease 时拒绝降级；先导出和审查状态，不得删除证据以强制回滚。
- `0008` 不是滚动升级迁移：应用前必须停止并排空旧 publisher/reconciler，确认没有活动 `publishing` lease，再迁移并一次性切换到会写 `publisher_lease_kind` 的新版本。禁止新旧 worker 混跑；旧版本既不能区分 reconciliation lease，也不会填写新字段。
- `0003`、`0007` 仍缺少非空生产数据库的受审升级/backfill 路径；本手册不是迁移批准。
- 本阶段没有证明 network partition、生产角色/RLS、keyring/rotation、备份恢复、官方微信、真实阿里云或真实家庭数据安全。

## 验收清单

- [x] live recovery suite 在隔离 PostgreSQL/Redis CI 中通过且没有 skip（PR #4/run 31995209811，commit `48242e8`）
- [ ] CI artifact/log redaction 门槛：run 31995209811 仍输出 runner-local Redis URL、PostgreSQL endpoint 片段，以及预期约束失败的 `ERROR/DETAIL/STATEMENT`（含合成 UUID/固定测试 hash）；未发现消息正文或真实 external user ID，但在这些诊断字段被抑制/redact 并重新扫描前不得勾选
- [x] 同一 outbox ID 最终只有一个 canonical job、一个消费 receipt 和一个 domain effect
- [x] retained failed 与历史 durable failure 不会因 Redis 丢失或部署策略变化而复活
- [x] `send_uncertain` 在 timeout/abort/lease expiry 后保持终态且 adapter 调用不增加
- [ ] 默认 production worker、真实外发及所有高风险能力仍 fail-closed
- [ ] network partition、官方状态查询和明确未送达修复仍被列为未完成，而非由本次演练推断完成
