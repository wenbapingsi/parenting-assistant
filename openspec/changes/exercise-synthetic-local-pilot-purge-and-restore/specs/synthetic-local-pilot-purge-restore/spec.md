## Purpose

定义 fixed-public-fixture synthetic local pilot 的 offline payload purge 与 rollback-fenced
quarantine restore checkpoint。该 capability 只清除 exact proof/turn payload、演练一份 pre-stop
加密冷备份，并以 business backup 外的 monotonic watermark 阻止恢复重新激活 authority；它不是
真实数据 retention、physical-purge 或 backup/restore 发布证据。

## ADDED Requirements

### Requirement: pilot `0003` up/down 文件必须冻结最小 purge receipt 与不可回退 catalog

系统 SHALL 只由 offline migrator 在 exact `0001+0002` ledger、direct-role/schema/path/catalog
attestation 全部通过后应用
`0003_local_pilot_purge_restore.up.sql`；paired down file SHALL 精确命名为
`0003_local_pilot_purge_restore.down.sql`。runtime startup SHALL 只接受 exact
`0001+0002+0003` prefix，SHALL NOT 执行、修复、跳过 purge migration 或创建 maintenance
credential。

`0003_local_pilot_purge_restore.up.sql` SHALL 建立每个 household 最多一份的 immutable purge
receipt，且字段按顺序精确为 `purge_request_id`、`household_id`、`deletion_request_id`、
`requested_by_member_id`、`stop_use_epoch`、`purge_epoch`、`watermark_sequence`、
`status`（固定 `active_payload_purged`）、`stopped_at`、`purged_at`。它 SHALL NOT 保存任何
其他字段，包括正文、ciphertext、proof/turn fingerprint、cookie/session/proof、archive/key path 或
digest、password、reason、IP、header、provider reference 或 client timestamp。

成功 purge 的同一 transaction SHALL 将 household 从 `deleting/1` 推进到 terminal
`deleted/1`，保留该 household row、两个 revoked members、immutable deletion receipt 与 immutable
purge receipt，并 SHALL 物理删除该 household 的所有 `local_pilot_login_proofs` 与
`local_pilot_turns` rows。`0003_local_pilot_purge_restore.down.sql` SHALL NOT 充当 restore 或
purge，且 SHALL 在 purge receipt、`deleted/1` 或不可逆 purge evidence 存在时拒绝降级。

#### Scenario: purge 后尝试 downgrade 或 authority rollback

- **WHEN** offline down、runtime 或任一 role 尝试删除 receipt、重建 proof/turn、恢复 active member/
  household 或降低 stop-use/purge epoch
- **THEN** 操作原子失败，现有 `deleted/1` household、revoked members、两份 receipt 与 zero
  proof/turn payload 状态保持不变

### Requirement: maintenance 必须是仅 recovery 可用的第四个 direct LOGIN role

系统 SHALL 使用 externally bootstrapped 的第四个 direct PostgreSQL `LOGIN` maintenance service
role。该 role SHALL non-superuser、non-owner、non-`BYPASSRLS`、`NOINHERIT`、无 membership/
create/replication/temporary/object ownership，并 SHALL 只有 exact database `CONNECT`、schema
`USAGE` 与 `pa_local_pilot_apply_purge_watermark` `EXECUTE`，无
table/sequence/direct-DML/generic-function 权限。

maintenance 的随机 plaintext SCRAM password SHALL 只存在于 PGDATA/business archive/runtime bundle
之外的 canonical private `recovery-secrets` file。PostgreSQL 内部 SCRAM verifier MAY 存在于
PGDATA，但 API、ordinary serving Compose、runtime、issuer 与 migrator SHALL NOT 读取或挂载
`recovery-secrets`。

只有 one-shot network-none recovery image MAY 读取该 password。recovery PostgreSQL SHALL 固定
`listen_addresses=''`、不得创建 TCP listener，并 SHALL 只通过 private Unix socket 和 exact local
`scram-sha-256` HBA 直接登录 maintenance role。支持路径 SHALL NOT 使用 trust/peer HBA、TCP/DNS、
superuser database session、`SET SESSION AUTHORIZATION`、`SET ROLE` 或 password command-line
publication。

#### Scenario: serving container 或错误 role 尝试调用 purge

- **WHEN** `PUBLIC`、runtime、issuer、migrator、ordinary API/Compose、direct superuser evidence 或有
  table DML 的替代 identity 尝试调用/模拟 purge
- **THEN** exact ACL/image/mount/HBA/`pa_local_pilot_apply_purge_watermark` attestation 失败，不得
  删除 proof/turn、创建 purge receipt 或被接受为 checkpoint evidence

### Requirement: monotonic authority watermark 必须位于 business backup 之外并 canonical append-only

系统 SHALL 将 watermark 存入一个不属于 PGDATA、business archive、archive-key root、runtime bundle
或 restored volume 的 canonical private root。watermark key SHALL 与 archive key、PAF2、proof、
request-ID、session、TLS 与 database credentials purpose-separated。

每个 published record SHALL 使用 versioned canonical bytes、strictly increasing sequence、
predecessor digest/authenticated chain，并只记录 exact profile/catalog digests 与以下命名字段：
`purge_request_id`、`household_id`、`deletion_request_id`、`requested_by_member_id`、
`stop_use_epoch`、`purge_epoch`、`watermark_sequence`、fixed
`status=active_payload_purged`、`stopped_at`、`purged_at`。deletion-only record MAY 在 purge
尚未发生时省略尚不存在的 purge-only values，但 SHALL NOT 使用别名或其他 deletion/purge 字段。
record SHALL NOT 包含正文、ciphertext、proof/session、credential、archive key 或 unrestricted
metadata。

record SHALL 先写入 exclusive temporary inode、sync、重新精确校验并 atomic publish 为下一个
sequence，再 sync parent directory。published record SHALL 不可 rewrite/truncate/reorder/delete。
gap、rollback、unknown version、extra entry、invalid authentication、partial publish 或
watermark/database mismatch SHALL fail closed。

#### Scenario: pre-stop backup 的 authority 旧于 external watermark

- **WHEN** restored backup 表示 `active/0`，而有效 external watermark 已记录后续 deletion/purge epoch
- **THEN** 系统 SHALL 以 watermark 为 authority，在无 listener quarantine 中 replay stop-use/purge；
  SHALL NOT 信任 backup 内旧 epoch、直接启动 serving 或降低 external sequence

### Requirement: pre-stop business backup 必须 cold、加密且不可携带 recovery secret

fresh E2E SHALL 在 `0003_local_pilot_purge_restore.up.sql` 已安装、固定 proofs/turns 已建立但
deletion 尚未发生时，cleanly stop ingress、API 与 PostgreSQL。只有在 exact serving/database
processes 已 absent 后，network-none backup process MAY 以 read-only mount 读取 nonce-bound source
volume 并创建一份 versioned cold business archive。

系统 SHALL 验证 source volume receipt、PostgreSQL major version、clean shutdown、database identity、
file type/owner/mode/size/link 与 exact `0001+0002+0003` catalog marker。它 SHALL NOT mount runtime
secrets 或 `recovery-secrets`，也 SHALL NOT publish plaintext archive。

archive SHALL 使用 fresh random key 与 AEAD 保护；key SHALL 独立于 watermark/runtime/database keys
并发布到 archive 外的 separate canonical private target。manifest SHALL 作为 exact AAD，并只含
format/profile、source-volume receipt、migration digests、creation time、algorithm/nonce、
encrypted byte count 与 ciphertext digest。archive/manifest/key SHALL exclusive/no-follow/atomic
publish，并以 exact completion marker 绑定。

#### Scenario: archive、key、manifest 或 source volume 发生 drift

- **WHEN** wrong key、tamper、truncation、extra file、link/path substitution、incomplete marker、
  source-volume mismatch 或 non-clean PostgreSQL state 被发现
- **THEN** backup/restore 固定失败，不得发布可接受 archive、写 quarantine volume、启动 PostgreSQL
  或删除 source evidence

### Requirement: `pa_local_pilot_apply_purge_watermark` 必须幂等 replay stop-use 后再清除
proof/turn payload

`0003_local_pilot_purge_restore.up.sql` SHALL 创建一个 exact-owner、fixed
`search_path=pg_catalog`、schema-qualified、
`SECURITY DEFINER` routine，名称 SHALL 精确为 `pa_local_pilot_apply_purge_watermark` 且不得创建
任何同义 purge/replay routine。该 routine SHALL 验证 direct maintenance `session_user`、无 role
substitution，并将参数精确绑定到 `purge_request_id`、`household_id`、
`deletion_request_id`、`requested_by_member_id`、`stop_use_epoch`、`purge_epoch`、
`watermark_sequence`、fixed `status=active_payload_purged`、`stopped_at`、`purged_at`。它
SHALL NOT 接受 body、reason、archive path/key、arbitrary household/table/SQL、字段别名或其他
deletion/purge 字段。

routine SHALL 按 household → sorted members → deletion receipt → purge receipt 固定顺序加锁，并只
接受：

1. exact current database 已 `deleting/1`、夫妻均 revoked 且 deletion receipt 与 watermark 一致；
2. exact quarantined pre-stop backup 为 `active/0`、固定夫妻均 active 且无 deletion/purge receipt。

第二种状态下，routine SHALL 先按 watermark 原子重建 immutable deletion receipt、设置
`deleting/1` 并 revoke 两个 members，才可删除 payload。随后同一 transaction SHALL 删除该
household 全部 proof/turn rows、验证 zero remain、将 household 推进到 terminal `deleted/1`，再
插入具有上述精确十字段的 immutable purge receipt 并返回该 projection。same watermark/ten-field
receipt replay SHALL 返回同一 receipt；任一字段不同或 partial/newer/foreign state SHALL fixed
conflict 且零部分变更。

external deletion-watermark record SHALL 在 routine 前 durable publish；数据库 commit 与 final
purge-watermark record durable publish 均完成后才可报告完成。未知 commit SHALL 销毁 physical
connection，并只以上述相同十字段重验/恢复，SHALL NOT 改写任一字段或 blind retry 新
`purge_request_id`。首次调用前 recovery orchestrator SHALL 只冻结一次 canonical millisecond
`purged_at`，拒绝早于 `stopped_at` 或晚于当前系统时间的值，并在原库 retry 与 stale-backup restore
中传入同一 authenticated value；PostgreSQL SHALL NOT 为 restore 生成替代 completion time。

#### Scenario: purge 在 watermark、DELETE、COMMIT 或 final-record 边界崩溃

- **WHEN** recovery process 在任一边界被终止后以相同 invocation 和上述精确十字段重启
- **THEN** stop-use 始终保持；系统只可安全完成一次 proof/turn purge 与一份 purge receipt，或从
  committed receipt 补写缺失 final watermark，不得重建 authority、删除 tombstone 或误报完成

### Requirement: restore 必须在无监听 quarantine 中先 replay/purge 再 attestation

restore SHALL 只写入 fresh canonical initially absent、invocation-labeled quarantine volume。ordinary
Compose、API、ingress、host port、runtime secret 与 application network SHALL 在 restore/replay/
attestation 全程 absent。network-none recovery process SHALL 对 archive 执行 AEAD/manifest/path/
link/device/owner/mode/size/extra-file 验证后才可解密写入。

restored PostgreSQL SHALL 在 network-none recovery image 内以 `listen_addresses=''` 启动，不得
创建 TCP listener，并 SHALL 只使用 private Unix socket。系统 SHALL 先 attestate exact pre-stop
`0001+0002+0003` database/catalog/direct-role state，再验证 rollback-independent watermark 新于
restored authority，通过该 Unix socket 的 exact local-SCRAM direct maintenance role 调用
`pa_local_pilot_apply_purge_watermark`，并在任何 serving/promotion 前证明：

- database stop-use/purge epochs 与 watermark exact equal；
- household 为 terminal `deleted/1`、两个 members revoked 且 version 不回退；
- deletion/purge receipts exact match；
- proof/turn rows 为零且无 unexpected household；
- full catalog/policy/function/ACL inventory exact；
- recovery HBA/socket/process/temporary secret files 全部 absent。

只有 receipt-bound quarantine-complete marker MAY 允许后续 synthetic launcher attach restored
volume。promotion 后 exact same-ID deletion receipt replay MAY 成功；旧 proof/session、turn POST/GET
和新 deletion ID SHALL 全部拒绝。

#### Scenario: quarantine 尚未完成 replay 或 epoch attestation

- **WHEN** 任一 listener/API/runtime 尝试 attach 未完成、marker 不匹配、watermark 落后/缺失或仍含
  active proof/turn 的 restored volume
- **THEN** launcher 固定拒绝且不打开端口；旧 authority 不得被 serving process 观察

### Requirement: archive expiry 与 destructive cleanup 必须精确且不得冒充 purge

archive expiry SHALL 只在 restore evidence 完成后，对 recorded archive/manifest/completion-marker/
archive-key inode 与 parent identity 重新 attestate。它 SHALL clear owned key bytes、只删除 exact
invocation-owned targets、sync private parents 并验证 absence。失败 SHALL 返回 fixed
`backup_expiry_incomplete`，保留 stop-use/watermark evidence，且不得报告完整 checkpoint。

fresh Docker E2E SHALL 覆盖 cold backup、final-business-state deletion、deletion watermark、injected
purge crash/resume、purge receipt/final watermark、stale-backup quarantine restore、replay/purge/
epoch attestation、post-promotion authority negatives、receipt/secret/plaintext canary scans、archive/
key expiry 与 exact cleanup。只有 containers/networks/primary+quarantine volumes/bundle/
recovery-secrets/watermark/archive targets 的 invocation identity 和 absence 全部验证后，才可输出
`LOCAL_PILOT_PURGE_RESTORE_E2E_OK`。

Docker volume destruction、Compose down、archive unlink、key-file unlink 与 final harness cleanup
SHALL NOT 被记录为 business payload purge、forensic erasure、production backup expiry 或 approved
retention evidence。

#### Scenario: cleanup target 不匹配或 expiry 未完成

- **WHEN** 任一 target pre-exists、identity/label/inode 漂移、含 unexpected child、仍被使用或无法精确删除
- **THEN** E2E 固定失败并停止自动清理，不得扩大路径、强制删除 unattested resource 或输出 success

### Requirement: purge/restore checkpoint 不得改变 real-data release state

本 change SHALL 只处理一个 fixed public synthetic household、PostgreSQL proof/turn rows、一份本地
加密 archive、一个 ephemeral recovery credential 与 invocation-owned watermark。它 SHALL NOT 接受
真实家庭数据，也 SHALL NOT 实现/声称 approved retention、real tombstone、production custody、
application/object/queue/index/provider purge、off-host backup、provider deletion、family consent、
export、pediatric approval 或 release review。

即使 `0003_local_pilot_purge_restore.up.sql`、
`0003_local_pilot_purge_restore.down.sql`、maintenance ACL、cold backup、monotonic watermark、
crash recovery、quarantine restore、fresh E2E 与 independent P0/P1 review 全部通过，14 个
real-data gates 仍 SHALL 全部 `pending`，包括 `deletion_stop_use`、`physical_purge` 与
`backup_restore`。preflight SHALL 继续固定 `ready=false`、`runnable=false`、
`acceptsFamilyData=false`，现有 real-pilot/Skill 未完成任务 SHALL 保持未勾选。

#### Scenario: 全部 synthetic purge/restore evidence 通过

- **WHEN** 本 change 的 implementation、tests、fresh Docker E2E、cleanup 和 review 全部完成
- **THEN** 结论只能是 fixed-public-fixture synthetic purge/restore checkpoint 通过；所有 14 gates、
  false/false/false preflight 与真实家庭数据禁止状态保持不变
