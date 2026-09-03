## Purpose

定义本地真实文字候选的持久单次登录 proof、成员绑定幂等坐标及 authority-atomic 本地回复处理；即使这些
准备能力完成，缺少 HTTPS/secret/Compose/删除清除与正式批准时仍不得接收家庭资料。

## ADDED Requirements

### Requirement: proof redemption 必须持久且原子单次

系统 SHALL 只持久化 purpose-separated keyed JTI fingerprint、household/member、member-version、固定
purpose/loopback audience、issue/not-before/expiry、persisted 与 consumed timestamp。系统 SHALL NOT
持久化 bearer proof、raw JTI、signature、签名密钥、正文或 free-form metadata。数据库 SHALL 使用
PostgreSQL `statement_timestamp()` 作为签发窗口校验和消费时间的权威时钟。

每次消费 SHALL 在一个 direct runtime PostgreSQL transaction 内先按 household→member 顺序锁定 active
authority 和 exact member version，再以全部 proof 绑定为条件原子更新 exact 未消费 proof 的 consumed
timestamp。
并发、进程重启、重复提交、响应丢失、过期、尚未生效、撤权、删除或任意绑定不一致都 SHALL NOT 返回
principal。

standalone catalog SHALL 固定为 households、members、login proofs、turns 四张业务表加 migration
ledger；四张业务表均 SHALL `ENABLE/FORCE RLS`，catalog attestation SHALL 固定 15 条 policy 和四个
function。migrator、issuer、runtime SHALL 使用三个分离的 direct role；issuer/runtime SHALL 无 membership、
ownership 或提权属性，issuer 只能 execute issue function，runtime 只能 execute consume function 和既有
最小 authority/turn surface，二者都 SHALL 无 proof-table ACL。

#### Scenario: 两个进程并发消费相同 proof

- **WHEN** 两个 runtime connection 同时提交相同有效 proof
- **THEN** 恰好一个 transaction 返回绑定 principal，另一个固定拒绝且不得签发 session

### Requirement: request coordinate 必须由可信主机绑定 principal

系统 SHALL 以独立 32-byte key、固定 purpose 和 canonical framing 对 household/member 与 canonical
32-byte Idempotency-Key 做 keyed derivation。输出 SHALL 是稳定、结构合法的 UUIDv7；其 timestamp bits
SHALL 被视作 opaque material，不得解释为事件时间。

同一 principal/key 在重启后 SHALL 得到同一 coordinate；配偶或家庭不同 SHALL 得到不可关联的不同
coordinate。客户端、proof、模型或 Skill SHALL NOT 直接指定 request UUID。

#### Scenario: 配偶复用相同 key

- **WHEN** husband 和 wife 使用相同 Idempotency-Key
- **THEN** 两个 trusted-host coordinates 不同，且双方只能访问自己的 member-private turn

### Requirement: 本地回复处理必须处于 authority lock 内

系统 SHALL 在处理正文前于同一 transaction 按 household→member 顺序锁定并重验 active authority。
只有锁成功后才能运行 bounded code-owned local reply policy、加密 request/reply 并写入 exact private
turn。policy SHALL 不持有 queryable、secret、provider、channel、filesystem、network、queue 或外部
effect capability。

删除或撤权先线性化时，系统 SHALL 在 policy 调用前拒绝；处理先锁定时，删除或撤权 SHALL 等待该
transaction 完成。timeout、abort、policy错误、畸形输出或持久化失败 SHALL 回滚整个 transaction。

每个 login/submit/exact-pull operation SHALL 使用一个 host-owned 10 秒 deadline，并在 request aborted 或
response/socket close 时触发同一个固定取消原因。信号 SHALL 贯穿 proof、principal-bound derivation 边界、
policy、field protection、storage 和 exact pull；proof connect/query/COMMIT 在取消时 SHALL 销毁物理连接，
包括迟到才完成的 connect。系统 SHALL NOT 用 detached policy `Promise.race` 让 plaintext 处理逃离
authority transaction。

#### Scenario: 删除先取得 household lock

- **WHEN** household 删除 transaction 先锁定并提交 deleting 状态，旧 session 随后提交正文
- **THEN** local reply policy、加密和 turn INSERT 都不会执行

### Requirement: durable-auth change 不得激活 runtime

系统 SHALL 保持没有 pilot `index.ts`、listener、health route、Compose service、env activation、secret
tmpfs/bootstrap、proof delivery 或外部 capability；provider/channel/queue/worker/outbox/model 与可执行
Skill runtime 数量 SHALL 为 0。Pilot preflight SHALL 继续 `ready=false`、`runnable=false`、
`acceptsFamilyData=false`，且所有真实数据 gate 保持 pending。

在 runnable review 前，系统 SHALL 将 exact session codec、turn repository 与 PostgreSQL provider/DSN
绑定到受审 direct credentials，并取得 route→真实 PostgreSQL 的 composition evidence；仅 structural port、
unit fake 或 isolated DB live file SHALL NOT 视为此绑定。

#### Scenario: preparation tests 全部通过

- **WHEN** proof、derivation、authority-atomic 和 PostgreSQL tests 通过
- **THEN** 结果只构成 preparation evidence，不允许输入真实家庭或儿童文字
