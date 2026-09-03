## Purpose

定义本地文字试点的 exact、未监听组合，使 secret、session、proof、turn 与 direct PostgreSQL runtime
不能被 structural substitute 替换，同时继续禁止网络启动和真实家庭数据。

## ADDED Requirements

### Requirement: secret bundle 必须精确、独立且及时清除

系统 SHALL 只接受固定七文件 secret inventory：runtime database URL、PAF2 keyring、proof signing key、
request-ID derivation key、session signing key 与匹配 TLS certificate/private key。request-ID key SHALL
为独立 32-byte material，并 SHALL 与 proof/session/每个 PAF2 master key 不同。

loader 结果 SHALL 具有不可伪造 active exact brand；structural copy、spread、prototype forge、getter、额外
文件、link 与 unsafe owner/mode SHALL 被固定拒绝。exact composition SHALL 在所有需要的构造器同步复制
密钥后、第一次异步 DB 操作前 dispose source bundle；成功、同步失败与异步失败均 SHALL 清除其拥有的
byte buffers。

#### Scenario: DB startup 尚未开始

- **WHEN** exact factory 已同步构造全部 derived crypto owners
- **THEN** 七文件 source bundle 已失效并清除，且没有 borrowed byte view 跨越第一次 database `await`

### Requirement: runtime database 必须是 exact sealed bundle

系统 SHALL 在创建 pool 前将 canonical `postgresql:` URL 的 encoded runtime username、non-empty
password、host、explicit port 与 single database path 精确绑定到独立提供的 role/deployment coordinates，
并拒绝 query、fragment、alternate host、IPv6 override 与 localhost alias。

runtime SHALL 固定 pool bounds/timeouts/application name/UTF-8/exact search path、`ssl:false` 和 PostgreSQL
negotiation，使环境 SSL defaults 不能改写该 local preparation connection。startup SHALL 使用 direct
runtime credential 验证 exact identity/catalog/ACL/RLS/function/session settings 与无 SSL transport。

该 bundle SHALL 不暴露 Pool、connect provider、transaction port、migration authority 或 generic queryable；
只暴露自己的 proof consumption、private-turn repository 与 disposal。所有 checkout SHALL one-shot destroy；
abort、late connect、partial failure、active disposal 与 ordinary close SHALL 关闭其拥有的 connection/pool，
并清除 derived PAF2 keys。

#### Scenario: secret URL 尝试改写部署坐标

- **WHEN** URL username、host、port、database 或 URL option 与 reviewed input coordinates 不完全一致
- **THEN** factory 在创建任何 Pool 或连接前固定失败，且不得披露 DSN/password

### Requirement: proof 与 turns 必须来自同一 exact runtime

系统 SHALL exact-bind code-owned local reply policy、PAF2 protector、proof codec/consumer、session codec、
request-ID deriver 与 runtime DB bundle。DB-backed proof consumer SHALL 只接受 exact runtime bundle；应用
SHALL 从同一个 bundle 取得 turn repository，并 SHALL 拒绝 proof 与 turns 来自不同 bundle 的组合。

source secret、derived crypto owners、runtime pool 与 Fastify application SHALL 有一条确定 ownership/close
chain。任意 partial construction failure SHALL 尝试清除所有已构造的独立 owner，即使前一个 disposer
失败。

#### Scenario: 两个各自合法的 bundle 被交叉组合

- **WHEN** proof consumer 绑定 bundle A，而 application 传入 bundle B
- **THEN** composition 在 route 注册/使用前固定拒绝，两个 bundle 均不得被当作同一 authority boundary

### Requirement: exact composition 必须保持 unlistened

factory MAY 创建 Fastify 内部未绑定 Node server object 并返回给 caller 使用 `inject()`。本 change SHALL
NOT 提供 `index.ts`、调用 `listen`/bind、打开 listening/server socket、接线 TLS ingress、读取
environment/secret directory、
添加 Compose service 或启用 provider/model/channel/queue/worker/outbox/Skill capability。

`pilot:preflight` SHALL 继续输出 `ready=false`、`runnable=false`、`acceptsFamilyData=false`，且 14 个真实
数据 gate SHALL 全部 pending。

#### Scenario: exact route-to-PostgreSQL tests 通过

- **WHEN** synthetic login/session/turn/replay/spouse/revoke/delete route evidence 在 PostgreSQL 17 通过
- **THEN** 结果只证明未监听 composition，不产生可连接 endpoint，也不允许输入真实家庭或儿童文字
