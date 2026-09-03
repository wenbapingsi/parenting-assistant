## Purpose

定义一个与运行时完全分离的 synthetic-only 离线初始化与全栈证据流程，在不接触家庭数据的前提下创建
固定外部卷、运行时秘密和一次性 proof，并验证受支持的 HTTPS→PostgreSQL 路径。

## ADDED Requirements

### Requirement: bootstrap authority 必须与 runtime 镜像和网络隔离

系统 SHALL 使用独立 pinned bootstrap image，并 SHALL 以 `network=none`、无 host port、私有 Unix socket
运行临时 PostgreSQL。bootstrap image MAY 包含 migrator/issuer/provisioning capability；runtime 与 ingress
image SHALL NOT 包含 bootstrap entrypoint、pilot migration assets、privileged credentials 或可调用 offline
command。ingress image 还 SHALL 仅包含 fixed TCP relay 与 Node runtime，不得包含 secret mount、database
coordinate、dynamic target 或 application dependency closure；runtime 与 ingress SHALL 分别通过 exact image
policy。
无凭据且无法由 runtime entrypoint 到达的 shared DB helper code SHALL 记录为后续 image-minimization debt，
不得被描述为 runtime authority。

动态密码、签名 key 与 proof bearer SHALL NOT 出现在 argv、environment、Docker inspect、stdout、stderr 或
container logs。

#### Scenario: deployed image inventory 出现 bootstrap capability

- **WHEN** final runtime/ingress image 可解析 bootstrap entrypoint/migration assets，或 runtime import graph 暴露
  可调用的 provisioning/issuance command
- **THEN** image gate 固定失败且不得启动 runtime Compose

### Requirement: volume 初始化必须由 nonce 与 completion marker 双重证明

host command SHALL 拒绝任何已存在的 fixed volume，并 SHALL 只把带本次随机 nonce 的新 volume 视为本次
所有。Docker labels SHALL NOT 单独构成完成证明。bootstrap SHALL 先 clean shutdown 并返回 unsealed volume
与 staged artifacts；host SHALL 精确验证并 atomic rename/fsync 完整 bundle。只有发布成功后，独立
`network=none` marker writer 才可最后 atomic write/fsync PGDATA marker。marker SHALL 绑定 contract、
initializer image ID、nonce 与 published receipt digest。

supported startup SHALL 交叉校验 exact label set、image/nonce marker、published receipt、无并发 attachment、
runtime/ingress exact image ID 与三服务三网络 topology；container create 后 SHALL 再次复核两个 image ID。

#### Scenario: bootstrap 在写 completion marker 前失败

- **WHEN** 任一步骤失败、超时或结果不确定
- **THEN** runtime SHALL 不得采用该 volume，且 cleanup 只能处理仍匹配本次 nonce 的资源

### Requirement: secret 与 proof 产物必须一次性原子发布

系统 SHALL 在 repo 外、owner-only、原本不存在的 sibling staging directory 构造固定 inventory。所有文件
SHALL 使用 exclusive create、write/fsync、`0400`、regular/no-link、`nlink=1` 与稳定 metadata。Linux 下
container SHALL 显式设置 recorded host euid/egid，host SHALL 再次验证；不得依赖 Docker Desktop UID 映射。
发布 SHALL 是最终 bundle directory 的一次 rename 加 parent fsync，不得逐文件暴露部分结果。

runtime bundle SHALL 恰好含七个 reviewed secret；proof bundle SHALL 恰好含 husband/wife 两个 bearer；receipt
SHALL 不含 password、key、raw JTI、signature 或 proof。

#### Scenario: proof 已登记但 bundle 无法原子发布

- **WHEN** rename、metadata 或目录 fsync 失败
- **THEN** 本次 volume/bundle SHALL 不得交给 runtime，错误输出不得包含任一 secret 或 bearer

### Requirement: PostgreSQL role graph 与 runtime HBA 必须精确

系统 SHALL 创建互异 direct migrator/issuer/runtime LOGIN roles，三者均 SHALL 为
`NOSUPERUSER/NOBYPASSRLS/NOCREATEDB/NOCREATEROLE/NOINHERIT/NOREPLICATION` 且无 membership。pilot
database/schema SHALL 仅由 migrator owner；PUBLIC database CONNECT/TEMP 与 public-schema grants SHALL 撤销；
bootstrap superuser SHALL 在 clean shutdown 前变为 `NOLOGIN`。

runtime HBA SHALL 只允许 fixed API address 以 runtime role 使用 SCRAM，其他 host/local SHALL reject；runtime
secret root SHALL NOT 含 admin、migrator 或 issuer credential。clean shutdown 后、completion marker 写入前，
bootstrap SHALL 将 PGDATA 内 `initdb` 默认的 HBA 与 PostgreSQL config 原子替换为固定 fail-closed 内容；
marker writer、supported startup 与 runtime entrypoint SHALL 校验两者的 owner、mode、link count、size 与 digest，
不得保留可由 raw `postgres -D` 到达的 local `trust` 入口。

#### Scenario: runtime password 被用于 issuer 或 migrator role

- **WHEN** API namespace 用 runtime password 尝试连接 issuer/migrator
- **THEN** authentication SHALL 失败且不得产生 role/session state

### Requirement: runtime topology 必须精确分离 data、app-ingress 与 frontend

supported Compose SHALL 恰好包含 `postgresql`、`pilot-api`、`pilot-ingress` 与以下三条 fixed、
non-attachable network：internal isolated data `172.30.253.0/29` 仅含 PostgreSQL `.2`、API `.3`；internal
isolated app-ingress `172.30.252.0/29` 仅含 API `.2`、secret-free ingress `.3`；frontend
`172.30.251.0/29` 仅含 ingress `.2`，gateway mode 为 NAT 且 masquerade/ICC 均关闭。任一 subnet overlap、
option、attachment、IP、interface 或 endpoint identity drift SHALL fail closed。

PostgreSQL SHALL 只附着 data。API SHALL 只附着 data 与 app-ingress，不发布 host port，且 SHALL 只有两条
direct `/29` route、无 default route。ingress SHALL 只附着 app-ingress 与 frontend，是唯一具有 default route
且唯一发布 `127.0.0.1:3443` 的 service；其 relay target SHALL 固定为 API `172.30.252.2:3443`，不得获得任何
runtime secret。

#### Scenario: API 或 PostgreSQL 被附着到 frontend

- **WHEN** live Docker metadata 显示 API/PostgreSQL 有 frontend attachment、host port/default route，或 ingress
  获得 data attachment/runtime secret
- **THEN** topology gate SHALL 固定失败且不得把 listener 视为 synthetic-ready

### Requirement: full-stack evidence 必须保持 synthetic-only 且诚实失败

E2E SHALL 只使用固定公开 fixture 与固定 synthetic principals，并 SHALL 验证 TLS、proof single-use、spouse
isolation、idempotent replay、PAF2 ciphertext、三服务三网络 topology、runtime/ingress 双 image policy、logs、
网络路径与 exact cleanup。非 fixture input SHALL 在业务 capability 前拒绝。

API namespace 任一 public IPv4/IPv6、DNS、provider、metadata、LAN 或 host-gateway path 可达，或正向 control
无法建立时，synthetic network evidence SHALL 失败。Docker Desktop 上 foreign same-host bridge MAY 被阻断，
也 MAY 经 published path 抵达 ingress；如抵达，它 SHALL 只能获得 fixed TLS 1.3 unauthenticated `401`/no-store
response。该 foreign namespace 对 API app/data address 与 PostgreSQL `5432` SHALL 仍 TCP 不可达，host 非
loopback LAN IPv4 对 `3443` SHALL 不可达。不得用 timeout、Compose `internal` 标记或 unsupported 结果冒充
证据；即使 synthetic evidence 通过，real-data `networkEgressApproved` 与其他 13 个 release gates 仍 SHALL
保持 pending。

#### Scenario: foreign bridge 只能抵达未认证 ingress boundary

- **WHEN** foreign same-host container 能连接 published ingress，但不能连接 API 两个 fixed address 或 PostgreSQL
- **THEN** 仅当 ingress 返回精确 TLS 1.3 unauthenticated `401`/no-store response 时该 synthetic probe 才可通过；
  任一其他 response 或 protected-address TCP connect SHALL 失败

#### Scenario: synthetic E2E 全部通过

- **WHEN** fresh bootstrap、Compose、TLS、database、artifact、network evidence 与 invocation-owned cleanup 通过
- **THEN** 可输出 `LOCAL_PILOT_E2E_OK`，但结论仍仅允许固定 public synthetic fixture，real-text preflight 与
  全部 14 个 real-data gates 保持关闭
