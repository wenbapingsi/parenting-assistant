## Purpose

定义独立本地真实文字候选的离线双成员初始化和未组合认证私有 turn HTTP 内核；该能力在缺少持久
proof 消费、secret bootstrap、HTTPS 入口和完整真实数据 gate 时不得运行或接收家庭资料。

## ADDED Requirements

### Requirement: 离线初始化只能创建一个固定双成员 authority root

系统 SHALL 只允许独立 migrator 在 exact、空、已 attested 的 pilot 数据库边界内原子创建一个 active
household、一个 husband member 和一个 wife member。输入 SHALL 只含三个 host-generated canonical
UUIDv7；关系、初始状态、版本与 epoch SHALL 由代码固定。初始化 SHALL 使用 direct non-superuser
migrator、serializable transaction、稳定锁序和 FORCE RLS owner-only INSERT policy，并在全表独占锁内
仅为 owner-visible exact emptiness/final-state 校验临时 `NO FORCE`、随后恢复 `FORCE` 并重验
catalog；commit 前 SHALL 验证 exact `1/2/0` household/member/turn counts 且三表已恢复
`FORCE`。

系统 SHALL 拒绝任何非空、部分、额外对象、错误 role/path/catalog/ACL、重复或冲突状态，且 SHALL NOT
adopt、overwrite、delete 或回显数据库坐标。成功与失败连接都 SHALL 销毁；runtime SHALL 保持无迁移或
provision authority。

#### Scenario: 初始化目标已有一行

- **WHEN** 任一 pilot authority/turn 表在初始化锁后非空
- **THEN** 整个 transaction 失败关闭且不增加、修改或删除任何行

#### Scenario: runtime 尝试初始化

- **WHEN** runtime role 调用初始化 SQL 或 primitive
- **THEN** ACL、identity attestation 或 API type boundary 拒绝，且 runtime 无 migrator credential

### Requirement: 登录 proof 必须先持久、原子、单次消费

登录路由 SHALL 只接受一个 bounded opaque proof，并 SHALL 通过 typed proof-consumer port 验证 exact
version、audience、purpose、签名/MAC、issue/not-before/expiry、member version 和 nonce，同时在 durable
state 中原子消费 nonce 后才返回可信 principal。请求正文中的 household/member/relationship/role/session
声明 SHALL 被 strict schema 拒绝。

Stateless verification、process-memory replay set、cache-only record 或“签名有效” SHALL NOT 满足
proof-consumer contract。当前没有实现 durable consumer 时，系统 SHALL 没有可运行 entrypoint。
测试中的 process-memory fake SHALL 只能验证 port 交互，不得被记录为 proof
replay/restart/concurrency 的 durable evidence。未来 concrete consumer SHALL 在一个原子消费边界内验证
`iat`/`nbf`/`exp`、`jti`、active member/version 及所有固定 proof binding。
Durable proof state SHALL 由后续受审 change 扩展并重新 attestate 当前 exact 三表 catalog；系统 SHALL
NOT 在现有 catalog contract 之外静默增加运行表。

#### Scenario: 相同 proof 第二次登录

- **WHEN** 已消费 proof 被同进程、重启后进程或并发请求再次提交
- **THEN** durable consumer 固定拒绝，且不签发第二个 session

### Requirement: session 和 CSRF 绑定短期认证 principal

系统 SHALL 用独立 session key 签发 canonical、versioned、audience-bound session，绑定 server-generated
session ID、household/member、issued/not-before/expiry 和 CSRF fingerprint，最大 TTL 为 15 分钟。Cookie
SHALL 使用 `__Host-`、`Secure`、`HttpOnly`、`SameSite=Strict`、`Path=/` 且无 Domain。

每个 private-turn 操作 SHALL 从验证后的 session 恢复 principal，而不是读取 body/query/path identity；
mutation SHALL constant-time 验证 CSRF。数据库仓储仍 SHALL 在同 transaction 首先锁并重验 active
household/member，因此未过期 session 不能覆盖 revoke 或 deleting。

#### Scenario: session 有效但 member 已撤权

- **WHEN** session signature/expiry 有效而 durable member 已 revoked 或 household deleting
- **THEN** turn 仓储在 fingerprint、解密、写入或返回正文前失败关闭

### Requirement: turn idempotency 由 host 绑定 principal 后派生

Private-turn POST SHALL 要求 bounded Idempotency-Key，但 SHALL NOT 直接把其作为 request UUID、row key
或 principal coordinate。Trusted host SHALL 用 purpose-separated keyed derivation 绑定 authenticated
household/member，并生成 canonical UUIDv7 request coordinate。

同 principal/key/body 的 exact replay SHALL 返回原 coordinate；同 principal/key 不同正文 SHALL 固定
409；另一 member/household 的相同 key SHALL 形成不可关联的不同 coordinate。客户端 SHALL NOT 提交
requestId。

#### Scenario: 配偶使用相同 Idempotency-Key

- **WHEN** husband 和 wife 分别提交相同 key
- **THEN** host 派生不同 request coordinate，双方只能读取自己的 encrypted turn

当前 change 只有 typed deriver port 和单 principal fixed fake；上述 scenario SHALL 保持 pending，直到
concrete principal-bound deriver 与 HTTP cross-member negative test 完成。仓储 scoped-ID 测试 SHALL NOT
被冒充为 HTTP end-to-end evidence。

### Requirement: HTTP kernel 只允许 exact same-origin loopback HTTPS contract

Pilot routes SHALL 要求一个 exact loopback Host 和 same-origin Fetch Metadata；mutation SHALL 要求 exact
HTTPS Origin。系统 SHALL 拒绝 cross-site、missing/duplicate security header、alternate Host、CORS
preflight、HEAD/OPTIONS、unknown JSON field、oversize、malformed cookie/CSRF/proof/idempotency，以及任何
principal override。

响应 SHALL `no-store` 并使用 fixed content-free errors。登录只返回 CSRF 和 expiry；POST turn 只返回
request coordinate/created time；exact GET MAY 返回当前 member 自己的 request/reply。missing、malformed、
cross-member 和 inactive authority SHALL 不泄露资源存在性。

#### Scenario: cross-site 请求携带有效 cookie

- **WHEN** Origin 或 Fetch Metadata 不是 exact same-origin loopback HTTPS contract
- **THEN** 系统在 session/repository 调用前返回固定 403

### Requirement: route kernel 没有外部 effect 或动态 Skill capability

Turn 处理 SHALL 只运行 code-owned local safety，且 `healthAnswersEnabled=false`。Safety route SHALL 使用
固定本地模板；普通 non-health input SHALL 使用固定 unavailable reply。唯一业务 persistence SHALL 是
member-private turn repository。

Package SHALL NOT import or receive provider、channel、Agent、Skill、queue、worker、outbox、network client、
filesystem 或 secret-loader capability。该 change SHALL NOT 新增 index/listen/Compose/env activation，且
pilot manifest SHALL 继续 `ready=false`、`runnable=false`、`acceptsFamilyData=false`。
完成时 SHALL 记录 offline direct-PG17 provision 15/15 与 API 17/17 仅为 preparation evidence。

当前 POST 在 session/CSRF 后、repository authority lock 前运行 local safety。未来 runnable composition
SHALL 将 code-owned reply policy 放入同一 authority-locked critical transaction 或等价的受审原子边界；
独立 preflight 或尚未过期 session SHALL NOT 被视为 deletion/revoke stop-use 证明。

#### Scenario: kernel 构建完成

- **WHEN** 所有 route/unit/database tests 通过
- **THEN** 这只构成未组合 preparation evidence，不关闭任何 real-data gate，也不允许录入家庭文字

## Superseded implementation note (2026-08-28)

本 spec 的历史 port/kernel 语义不回写。后续 `implement-local-pilot-durable-auth` 已实现四业务表+ledger、
15 policies、migrator/issuer/runtime direct roles、concrete durable proof consumer、principal HMAC
request-ID、authority-locked reply policy 与固定取消；但 session/turn/provider exact composition、
index/listener/HTTPS/Compose/secret bootstrap 仍缺，14 个 real-data gates 均未关闭。
