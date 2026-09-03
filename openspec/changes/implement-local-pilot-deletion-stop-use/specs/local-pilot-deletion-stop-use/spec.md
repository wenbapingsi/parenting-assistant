## Purpose

定义 fixed-fixture synthetic local pilot 的原子 stop-use checkpoint：已认证的固定 system
administrator 可获得一份不可变 receipt，而 household、members、proofs 与所有后续 turn
能力必须在成功响应前同步失效。该证据只是 synthetic checkpoint，不是 physical purge 或
real-data release。

## ADDED Requirements

### Requirement: pilot `0002` 必须以不可逆状态和不可变 receipt 扩展 exact catalog

系统 SHALL 只由 offline migrator 在 exact `0001` ledger prefix、direct role、schema/path 与 catalog 全部
通过 attestation 后应用 `0002`。runtime startup SHALL NOT 执行、修复或跳过该 migration，并
SHALL 在 checksum/prefix 或 catalog drift 时 fail closed。

`0002` SHALL 建立每个 household 最多一份的 immutable deletion receipt，只保存 server-derived
request ID、household/member coordinates、固定
`stop_use_committed`、positive epoch 与 database timestamp。它 SHALL NOT 保存 reason、正文、request
body、IP、header、cookie、proof、ciphertext 或 client timestamp。

household SHALL 只能从 `active/0` 进入 `deleting/1`，且 SHALL NOT 恢复 active 或回退/跳变
epoch。receipt SHALL 不可 update/delete；未消费 proof MAY 保留为 immutable ledger row，但其
issue/consume 路径 SHALL 通过同一个 non-active household fence 失效。down migration SHALL 不是
purge，并 SHALL 在 receipt、non-active household 或 stop-use revocation 存在时拒绝降级。

#### Scenario: stale volume 或非空 stop-use evidence 尝试迁移/降级

- **WHEN** ledger/catalog 不是 exact predecessor，或 down 路径发现已提交 receipt/non-active authority
- **THEN** migration 整体回滚，不得修复、删除 receipt/业务行或记录虚假 ledger

### Requirement: 完整 stop-use 必须只通过狭窄 definer routine 原子提交

系统 SHALL 创建一个 `VOLATILE STRICT PARALLEL UNSAFE SECURITY DEFINER` routine，固定
`search_path=pg_catalog`并 schema-qualify 所有 relation。`PUBLIC`、issuer 与非 direct runtime identity SHALL
无 `EXECUTE`；routine SHALL 复核 exact owner、direct runtime `session_user`、无 `SET ROLE` 替换，并从
transaction-local authenticated context 派生 household/member coordinates。runtime SHALL 无
receipt/member/household/proof 的通用写权限。

新请求 SHALL 按 household → sorted members 的固定顺序加锁，并只允许当前固定
synthetic husband/system administrator 发起。同一事务 SHALL 把
household 改为 `deleting/1`、撤销所有 active members 并增加 version、使所有未消费
proof 失效、写入 immutable receipt，然后才可返回成功。已加密 turn SHALL 保留，不得把
stop-use 实现为 physical purge。

#### Scenario: deletion 与 private turn 同时争用 authority

- **WHEN** turn transaction 与 deletion routine 在两个物理连接上并发
- **THEN** 若 turn 先 commit，deletion 在其后停止新工作；若 deletion 先 commit，turn 在重新校验后
  拒绝，且不得进入 PAF2/reply/turn SQL

#### Scenario: 非 runtime role 直接调用 routine 或修改 receipt

- **WHEN** issuer、PUBLIC、替换 role 或 direct SQL 尝试执行 stop-use 或变更已提交 receipt
- **THEN** PostgreSQL 固定拒绝，household/member/proof/receipt 状态不得部分变更

### Requirement: runtime bundle 必须只暴露同 bundle 的 deletion capability

sealed runtime bundle SHALL 只新增一个 branded deletion method，并 SHALL NOT 暴露 Pool、client、
query、transaction、migration 或 arbitrary function capability。startup SHALL attestate `0001+0002`
relation/column/constraint/index/trigger/routine/policy/ACL 全清单，deletion SHALL 使用与 proof/turn
相同的 direct runtime identity、database/schema 与 lifecycle。

新 receipt 成功 commit 后，durable household/member fence SHALL 使 proof/turn 新工作在 authority
revalidation 处拒绝，仅 exact same-request receipt replay MAY 继续。若 connection loss/cancellation
使 commit 结果不确定，bundle SHALL error-release 并销毁该 one-shot 物理连接，SHALL NOT 在同一 request
内自动重试；后续调用或替换进程 MAY 仅用同一 server-derived request ID 解析 immutable receipt。

#### Scenario: COMMIT 后连接断开且首次 HTTP 结果未知

- **WHEN** database 可能已 commit，但 API 未收到可证明的 routine result
- **THEN** 当前 bundle 不得继续 proof/turn/deletion 工作，并只能由替换进程用同 ID 读取已有
  receipt 或安全执行首次 transition

### Requirement: HTTPS deletion route 必须在 commit 后返回最小 receipt

系统 SHALL 只在 `POST /pilot/v1/household/deletion-requests` 提供 deletion surface。该 route SHALL 要求 exact
TLS/Host/Origin/Fetch Metadata、fixed synthetic household member session、matching CSRF、单一 raw JSON content
type、exact `{ "confirmation": "DELETE_HOUSEHOLD" }` body 与 canonical idempotency header。request ID
SHALL 由现有 principal-bound deriver 产生，不得把 client key 直接存储为 receipt ID。route SHALL
不接受 reason、自由文本或 client timestamp。

系统 SHALL 只在 receipt commit 并通过 exact validation 后，对新 receipt 返回 `201`，对 exact replay
返回 `200`。response SHALL `no-store`、清除当前 session cookie，且 body SHALL 只包含
`requestId`、fixed status、`stopUseEpoch`、`stoppedAt` 与 `replayed`。同一 request 的重试 SHALL 返回同一 durable receipt；
原 husband/system-administrator 使用不同 request ID 或 household coordinate mismatch SHALL 返固定非枚举
`409`，但非管理员 member 在 stop-use 前后都 SHALL 优先保持固定 `403`。任何 database/不确定失败
SHALL 返固定 `503` 且不得请求内重试。

#### Scenario: wife session、错误 confirmation 或额外 body 请求 deletion

- **WHEN** principal 不是 fixed system administrator，或 body/content-type/CSRF 不精确
- **THEN** body/content-type/CSRF 失败在 database 调用前以固定 `400` 拒绝；wife relationship 只由 narrow
  database routine 权威判断并以固定 `403` 映射；两者都不得产生 mutation 或泄露
  household/member/receipt 是否存在

#### Scenario: client 在 commit 后未收到 response 并在重启后重试

- **WHEN** 同一 principal 用同一 idempotency key 在 API restart 后重试
- **THEN** route 返回同一 immutable receipt，不得增加 epoch、创建第二 receipt 或恢复任何
  member/proof/turn authority

### Requirement: exact E2E 必须证明 post-stop-use 拒绝和精确清理

fresh synthetic E2E SHALL 从新 volume/bundle 开始，应用 exact `0001+0002`、provision 固定夫妻、
执行既有 TLS/auth/private-turn checks，再把 deletion 作为最后业务写入。它 SHALL 在 restart
后证明 receipt replay，并证明 proof exchange、turn POST/GET、wife/husband existing session 和直接
runtime mutation 全部拒绝。它 SHALL 扫描 receipt/database/container/log artifacts 中的 secret/正文
canary，然后只清理 nonce/receipt-bound 的三容器、三网络、synthetic volume 和 bundle。

E2E SHALL NOT 通过删除业务行来声称 physical purge；销毁 invocation-owned synthetic volume
只是 harness cleanup，不是数据保留/备份证据。

#### Scenario: deletion 后任一 proof/session/turn 路径仍可用

- **WHEN** exact E2E 在 stop-use commit 后尝试旧 proof、旧 session、新 turn、旧 turn 或直接 runtime
  mutation
- **THEN** 除 same-request receipt replay 外必须全部 fail closed，任一成功或 plaintext/secret 披露 SHALL
  使 checkpoint 失败

### Requirement: stop-use checkpoint 不得改变 real-data release state

本 change SHALL NOT 实现或声称 physical purge、backup expiry/restore、export、retention approval、
family consent、pediatric approval 或 real-data release。它 SHALL NOT 增加 provider/model/channel/queue/
worker/outbox/object-storage/executable-Skill capability，且 SHALL NOT 接受真实家庭数据。

即使 migration、routine、HTTPS、concurrency、fresh exact E2E 与独立 P0/P1 review 全部通过，
14 个 real-data gates 仍 SHALL 全部 `pending`，包括 `deletion_stop_use`。preflight SHALL 继续固定
`ready=false`、`runnable=false`、`acceptsFamilyData=false`。

#### Scenario: checkpoint 的全部 synthetic evidence 和独立评审通过

- **WHEN** 所有本 change tasks、tests、E2E 和 review 完成
- **THEN** 结论只能是 fixed synthetic household stop-use checkpoint 通过，14 个 gate 与
  false/false/false preflight 必须保持不变，真实家庭数据仍禁止
