## Purpose

定义一个可监听、可容器运行但只允许固定公开合成语料的本地试点壳，用真实 TLS、秘密保管、最小镜像与
网络隔离证据推进部署能力，同时继续拒绝任何真实家庭数据。

## ADDED Requirements

### Requirement: listened profile 必须由代码固定并保持 synthetic-only

系统 SHALL 固定 HTTPS audience/listen port、database/schema/role coordinates、两个 synthetic member
coordinates、readiness path 与唯一公开 fixture。fixture SHALL 包含 code-owned ID、provenance、review date、
SHA-256 digest 与 exact text，且 digest SHALL 在启动前复核。

系统 SHALL NOT 从 environment、request、volume label 或模型输出接受上述 authority coordinates。真实文字
preflight SHALL 继续为 `ready=false`、`runnable=false`、`acceptsFamilyData=false`。

#### Scenario: 任意真实文字或不同合成文字被提交

- **WHEN** listened turn route 收到不完全等于固定 fixture 的 bounded JSON body
- **THEN** 请求固定拒绝，且不得调用 proof/session、request-ID、reply policy、encryption 或 PostgreSQL 能力

### Requirement: secret bootstrap 必须形成稳定且最短生命周期的 exact snapshot

系统 SHALL 只从固定 Docker mount root 读取恰好七个 reviewed basenames。目标 daemon 上 root SHALL 为
`0:0/0755`，每个 file-backed source mount SHALL 为 app `10001:10001/0400`、`nlink=1`、readable 且 Docker
inspect SHALL 报告 `Type=bind`/`RW=false`；该合同 SHALL NOT 被描述为 portable Docker-secret behavior。
bootstrap SHALL 对 root 和每个文件执行 no-link、owner/mode/nlink/size、inode 与跨全批次 metadata 稳定性
校验。app tmpfs copy SHALL 以 exclusive/no-follow 方式创建；任意部分失败 SHALL 仅按已记录 inode 清理自己的
文件并固定失败。

exact loader/TLS/crypto/DB 构造完成后，系统 SHALL 在开始 listen 前清除 app-owned tmpfs copies。Docker
source mounts SHALL 明确保留到 container destroy；native TLS material 与 JavaScript DSN SHALL NOT 被描述为
可原位清零或原子轮换。

#### Scenario: secret 在七文件复制期间被替换

- **WHEN** 任一 source file 或 source directory metadata 在批次前后不一致
- **THEN** bootstrap 固定失败、不得开始 PostgreSQL startup/listen，并尝试安全删除所有已创建 tmpfs copies

### Requirement: HTTPS transport 与 synthetic data output 必须 fail closed

系统 SHALL 只构造 TLS 1.3 host，并验证 certificate validity、sole IP SAN `127.0.0.1`, server-auth usage、
reviewed key/signature strength 与 bounded lifetime。所有 route SHALL 保持 exact Host/Origin/Fetch Metadata
边界；state-changing route SHALL 保持 session/CSRF/idempotency 边界与 no-store response。

listened auth SHALL 只为两个 fixed synthetic principals 签发 session。POST replay 与 GET pull SHALL 在响应前
确认解出的 request/reply 分别等于 code-owned fixture/fixed local reply；不一致 SHALL 固定拒绝且不得返回
plaintext。

#### Scenario: labelled volume 内存在污染 turn

- **WHEN** runtime repository 返回 request 或 reply 不等于 reviewed synthetic pair
- **THEN** HTTPS route 固定拒绝并不得把该 request/reply 放入 response body 或日志

### Requirement: runtime image 与 Compose 必须是最小隔离边界

runtime image SHALL 仅包含 pilot entrypoint、必要 internal builds 与精确 production dependency closure，并 SHALL
排除 providers/channels/agent/worker/queue/Redis/BullMQ/OCR/cloud SDK。独立 ingress image SHALL 仅包含固定
TCP relay 与其 Node runtime，固定监听 `172.30.251.2:3443`、上游 `172.30.252.2:3443`，且 SHALL 不含 secret
mount、database coordinate、动态 target 或 application dependency closure。两个 image SHALL 分别通过 exact
inventory/config/source policy。所有 container SHALL non-root、read-only、drop all capabilities、
no-new-privileges、资源有界且只有受审 tmpfs/mount 可写。

standalone Compose SHALL 恰好包含 `pilot-api`、`pilot-ingress` 与 `postgresql`，不得 include/extend 其他 stack。
只有 secret-free ingress SHALL 发布 host port，且 SHALL 精确绑定 `127.0.0.1:3443`；API 与 PostgreSQL SHALL 无
host port。数据库 SHALL 使用固定 external preinitialized volume，runtime SHALL 不获得 migrator/issuer
credentials。唯一受支持 startup tooling SHALL 在 volume label、secret、concurrent attachment、image identity
或任一 service/network drift 时 fail closed，且 SHALL NOT create/migrate/seed/delete volume。raw Compose 只对
缺失 external volume/secret 自然失败；它不构成 present-volume label attestation 或受支持入口。

#### Scenario: 未初始化 volume 或多余 runtime dependency 存在

- **WHEN** external volume evidence 不精确，或 final image inventory 含任一 prohibited client/package
- **THEN** runtime gate 固定失败且不得开始 HTTPS listener

### Requirement: 三网络 trust boundary 必须精确并有 daemon-backed evidence

系统 SHALL 使用三个 fixed、non-attachable bridge，并 SHALL 精确拒绝 subnet overlap 或 attachment/options/IP/
interface drift：internal isolated data `172.30.253.0/29` SHALL 仅含 PostgreSQL `.2` 与 API `.3`；internal
isolated app-ingress `172.30.252.0/29` SHALL 仅含 API `.2` 与 ingress `.3`；frontend
`172.30.251.0/29` SHALL 仅含 ingress `.2`，使用 NAT gateway mode 且禁用 masquerade 与 inter-container
communication。

PostgreSQL SHALL 只附着 data。API SHALL 只附着 data 与 app-ingress，无 host port 且 routing table SHALL 只有
两条 direct `/29` route、无 default route。secret-free ingress SHALL 只附着 app-ingress 与 frontend，并 SHALL
是唯一具有 default route 和唯一发布 `127.0.0.1:3443` 的 service。发布证据 SHALL 在 API namespace 实测
PostgreSQL `5432` 可达，同时 public IPv4/IPv6、external DNS、metadata、LAN/host-gateway 与 provider endpoint
均不可达。

Docker Desktop 上，其他 same-host bridge MAY 经 published path 抵达 ingress；证据 SHALL 因而接受“TCP 被阻断”
或“TLS 1.3 后仅返回精确 unauthenticated `401` 且 `no-store`”两种结果，但 SHALL NOT 接受任何其他 response。
同一 foreign namespace 对 API app/data address 与 PostgreSQL `5432` 的 TCP SHALL 均不可达；host 非 loopback
LAN IPv4 对 `3443` 也 SHALL 不可达。该 synthetic network evidence SHALL NOT 自动把 real-data
`networkEgressApproved` 或任何 release gate 标为通过。

#### Scenario: foreign bridge 可抵达 published ingress

- **WHEN** same-host foreign bridge 经 host gateway、`host.docker.internal` 或 frontend address 抵达 `3443`
- **THEN** 它只能得到精确 TLS 1.3 unauthenticated `401`/no-store response，且仍不得 TCP 抵达 API 两个 fixed
  address 或 PostgreSQL；任一其他结果 SHALL 使 synthetic deployment evidence 失败

#### Scenario: YAML 标记 internal 但 API 实测仍能外联

- **WHEN** 任一受禁止 DNS/address/endpoint 从 API namespace 可达
- **THEN** synthetic deployment evidence 失败，不得仅凭 Compose `internal:true` 宣称 zero-egress

### Requirement: synthetic shell 不得改变 real-data release state

本 change SHALL NOT 关闭任何 real-data gate，也 SHALL NOT 增加 provider/model/channel/queue/worker/outbox/
object-storage/executable-Skill capability。真实数据入口 SHALL 等待 deletion/export/purge/retention/backup/
restore/consent/safety/logging 与独立 release review 全部完成。

#### Scenario: synthetic HTTPS evidence 全部通过

- **WHEN** TLS、route、image、Compose 与 network tests 通过
- **THEN** 结论仅为 fixed public synthetic fixture 可运行，真实家庭数据仍禁止
