# 体检与 ASQ-3 原件的写入、备份和隔离恢复

适用于 PostgreSQL 17、迁移 0030、单家庭专用数据库与本地私有对象目录。先在隔离库使用合成报告验证。Web 默认把新原件写入 PostgreSQL。对象模式沿用原表单和成员权限，既有报告保留原来源。本流程归档数据库和报告原件。历史 0029 报告归档仍可恢复，命令在私有隔离目标内核验旧账本并升级到 0030。

若 0030 数据库已导入知识目录或留有知识对象回收记录，创建报告归档会返回 `knowledge-storage-not-in-report-backup`。知识对象使用独立命名空间，此时应保存一致的整库备份、报告和知识对象的精确版本，以及单独保管的密钥，再在隔离环境验证恢复。当前报告归档命令适用于知识目录为空的数据库。0032 上传收件须先完成或取消，待暂存对象清理后方可打包。本地对象归档和普通隔离还原会逐字节核验已确认的收件原件。报告删除检查点只跟踪正式报告；收到 `unfiled-intake-needs-host-transfer` 时，保留原库并使用[计划整机搬迁](planned-cloud-host-transfer.md)迁移未归档收件。

## 接入写入服务

1. 在仓库根按 Node 24.18.0 安装依赖并运行 `npm run build --workspace @parenting-assistant/pilot-api`。准备该家庭对应的对象目录、独立的 socket 目录，以及只给写服务读取的配置目录。使用真实绝对路径，目录权限 0700，配置、密钥文件权限 0600。对象目录用于一个部署命名空间。
2. 在写服务配置目录创建如下 JSON，把示例值替换为本次隔离部署的实际值。`databaseUrl` 使用仅在回环连接的普通 schema owner，三个服务角色与安装时一致。密钥文件采用已有 PAF2 keyring 格式，与 Web 使用相同的密钥组。Web 进程只需读原件目录、访问 socket 和自身的运行账号；分开挂载写服务的配置与凭据。同一本机用户下的两个进程共享该用户的文件访问权限。

```json
{
  "root": "/private/pa-demo/objects",
  "socketPath": "/private/pa-demo/socket/writer.sock",
  "backendId": "local-reports",
  "namespaceId": "11111111-1111-4111-8111-111111111111",
  "householdId": "00000000-0000-7000-8000-000000000041",
  "databaseName": "demo_pilot",
  "schemaName": "demo_schema",
  "databaseUrl": "postgresql://demo_owner:<encoded-password>@127.0.0.1:5432/demo_pilot",
  "keyringFile": "/private/pa-demo/worker-config/paf2-keyring.json",
  "runtimeRole": "demo_runtime",
  "issuerRole": "demo_issuer",
  "maintenanceRole": "demo_maintenance"
}
```

3. 在写服务环境运行下列命令。输出 `{"status":"ready"}` 表示 socket 已开启。保留进程，在单独的 Web 环境为同一部署配置 `PA_REPORT_BLOB_READ_ROOT`、`PA_REPORT_BLOB_BACKEND_ID`、`PA_REPORT_BLOB_NAMESPACE_ID` 和 `PA_REPORT_BLOB_WRITE_SOCKET`，读目录对应 `root`，socket 路径对应 `socketPath`，两个标识与写服务相同。按既有方式启动该隔离 Web 实例。

```sh
export PA_REPORT_OBJECT_WRITER_CONFIG=/private/pa-demo/worker-config/writer.json
npm run reports:writer -- serve
```

4. 在体检与 ASQ-3 页面各上传一份合成报告，下载并比对原文件，再替换一次草稿原件。写服务中断时上传会失败。恢复服务后可用相同输入重试。正常发送 SIGTERM 会释放 socket。若进程异常退出且 socket 文件仍存在，先确认没有进程监听，再清理该遗留文件。关闭对象写入时，仅撤去 Web 的 socket 配置并重启 Web；已登记的原件仍需原读取配置。替换对象原件前要保留写服务，或者先停写并将原件反向还原。

## 清理与反向还原

在单独运维终端设置相同的 `PA_REPORT_OBJECT_WRITER_CONFIG`。执行 `npm run reports:writer -- reclaim-one` 回收一个已释放的版本或对账一笔已取消的上传。返回 `{"processed":true}` 时可继续处理，返回 false 表示此次未取得可处理项。若远端写入结果仍不明，保留意图待对账。操作员可用 `abandon-write <write-id>` 撤销已核实放弃、尚未发布的上传；停写时可用 `restore-original <report-id>` 把指定版本的原件还原到 PostgreSQL。两者通过相同的 `npm run reports:writer --` 入口执行。

## 创建配套备份

准备同一 PostgreSQL 17 版本的 `pg_dump`、`pg_restore`、`initdb`、`pg_ctl` 与 `postgres`。备份使用独立运维账号，该账号须能完整转储专用库，读取 PostgreSQL 系统标识和当前 WAL 位置。采集删除检查点时使用具备 BYPASSRLS 或等效完整可见性的运维账号。仅在备份进程提供其凭据。备份时间内会锁住对象相关表，安排停写窗口并暂停清理。私有目标的父目录须已存在，目标本身须为新路径。

```json
{
  "pgBin": "/usr/lib/postgresql/17/bin",
  "host": "127.0.0.1",
  "port": 5432,
  "database": "demo_pilot",
  "schema": "demo_schema",
  "backupUser": "demo_backup",
  "passwordFile": "/private/pa-demo/backup-config/password",
  "roles": {
    "migrator": "demo_owner",
    "runtime": "demo_runtime",
    "issuer": "demo_issuer",
    "maintenance": "demo_maintenance"
  },
  "householdId": "00000000-0000-7000-8000-000000000041",
  "backendId": "local-reports",
  "namespaceId": "11111111-1111-4111-8111-111111111111",
  "objectRoot": "/private/pa-demo/objects",
  "output": "/private/pa-demo/backups/snapshot-01"
}
```

运行 `npm run reports:backup -- create /private/pa-demo/backup-config/create.json`。将成功回执中的 `sha256` 单独保存，与备份分开保管。归档含数据库转储、清单和当时实际存在的密文对象，包括上传后尚待确认的对象。使用私有加密介质存放整套归档；数据库转储包含家庭元数据。PAF2 密钥组与删除水位另行保管。

## 恢复并验证

以普通系统用户运行。恢复配置示例如下，`expectedSha256` 取自先前独立保存的成功回执。

```json
{
  "bundle": "/private/pa-demo/backups/snapshot-01",
  "expectedSha256": "<64 lowercase hex characters>",
  "output": "/private/pa-demo/recovery/rehearsal-01",
  "pgBin": "/usr/lib/postgresql/17/bin"
}
```

运行 `npm run reports:backup -- restore /private/pa-demo/backup-config/restore.json`。工具新建私有集群，经临时 Unix socket 还原并验证数据库及对象版本，随后停库。成功的目标包含 `pgdata/`、`objects/` 和 `quarantine.json`，状态为 `quarantined`。恢复目录只有在收到成功回执后才可用于后续核验。

## 保存备份之后的删除状态

这个步骤需要仍可用的权威原库。新建的 v2 备份会记录 PostgreSQL 物理集群、时间线、数据库和 schema 的身份，以及 WAL 位置。后续在同一主库执行 `checkpoint`，用同一数据库快照采集家庭状态和报告清单。清单为每份报告保存与备份绑定的摘要，涵盖报告 ID、类型及精确到微秒的创建时间。永久删除后以相同 ID 重建的报告属于新记录。清理表中的对象也可能是替换过的旧版本，不能用它推断整份报告已删除。

在计划切换或灾备演练时先停写，保持权威原库停写至切换结束。按下例填写 `checkpoint.json`。账号、数据库和对象标识沿用创建备份时的配置，`expectedSha256` 取自单独保存的备份成功回执。

```json
{
  "host": "127.0.0.1",
  "port": 5432,
  "database": "demo_pilot",
  "schema": "demo_schema",
  "backupUser": "demo_backup",
  "passwordFile": "/private/pa-demo/backup-config/password",
  "roles": {
    "migrator": "demo_owner",
    "runtime": "demo_runtime",
    "issuer": "demo_issuer",
    "maintenance": "demo_maintenance"
  },
  "householdId": "00000000-0000-7000-8000-000000000041",
  "backendId": "local-reports",
  "namespaceId": "11111111-1111-4111-8111-111111111111",
  "bundle": "/private/pa-demo/backups/snapshot-01",
  "expectedSha256": "<backup manifest SHA-256>",
  "output": "/private/pa-demo/checkpoints/cutoff-01"
}
```

运行 `npm run reports:backup -- checkpoint /private/pa-demo/backup-config/checkpoint.json`。将生成的检查点目录与原库分开保管，将回执中的检查点 `sha256` 与截止时间另存于受信位置。每次采集都使用新输出目录。如果家庭仅提交了停用申请而尚未完成清除，命令会拒绝生成检查点。整户清除回放沿用报告维护过程支持的固定试点家庭和成员标识。主库切换到新时间线或数据库重建后，需要在新主库创建一份 v2 备份，才能继续采集与该来源匹配的检查点。

## 把删除状态应用到旧备份

在上文的 `restore.json` 中使用**新的恢复输出目录**并增加以下字段。原库已不可用时，只需要备份、检查点和各自的受信摘要。提供 `keyringFile` 后，工具还会在隔离库以主监护人的报告读取权限逐份验证保留的原件。密钥组由运维独立提供，保持 0600 权限。

```json
{
  "checkpoint": "/private/pa-demo/checkpoints/cutoff-01",
  "expectedCheckpointSha256": "<independently retained checkpoint SHA-256>",
  "keyringFile": "/private/pa-demo/recovery-keys/paf2-keyring.json"
}
```

再次运行 `npm run reports:backup -- restore /private/pa-demo/backup-config/restore.json`。成功回执中的 `deletionReplay` 给出截止时间、删除报告数量、放弃的未发布上传数以及家庭状态。家庭仍在用时，工具保留原备份中截止点仍存在的报告记录，放弃旧备份里所有未发布的上传，并回收已释放的文件。家庭已清除时会重放正式清除水位并核对数据库回执。此操作处理删除，保留报告的字段与原件仍是备份时的版本。

提供密钥组且有保留原件时，核对 `reportOriginals.status=verified` 与原件数量。零原件时状态为 `no-remaining-originals`，该结果不构成密钥正确的证明。没有匹配的检查点、截止点之后仍可能有写入，或存在其他资料和凭据的撤销待核对时，副本继续隔离。命令完成后始终停库。既有 v1 归档仍能按原方式隔离还原；它没有可与原库比对的来源身份，使用新检查点前需先在权威原库创建 v2 备份。

## 恢复后的离线验收

在计划切换或演练时使用 `assess`。保持原库和两处凭据库停写。本命令从头还原到一个新目录，逐份验证原件并在权威主库重新读取当前报告和家庭状态。核对比较两个时点的最终状态；两个时点之间新增后又删除的报告不会形成逐操作历史。普通 `restore` 的既有回执可用于追踪此前的演练。

复制上文带有 `checkpoint`、`expectedCheckpointSha256` 和 `keyringFile` 的恢复配置，将 `output` 设为新目录，并增加以下字段。数据库和 schema 取自已验证的备份。

```json
{
  "authority": {
    "host": "127.0.0.1",
    "port": 5432,
    "backupUser": "demo_backup",
    "passwordFile": "/private/pa-demo/backup-config/password"
  },
  "providerEnvironmentFile": "/private/pa-demo/cutover/provider-env.json",
  "credentials": {
    "mode": "match-current",
    "authorityRoot": "/private/pa-demo/authority-provider-vault",
    "candidateRoot": "/private/pa-demo/candidate-provider-vault"
  }
}
```

`provider-env.json` 是拟用于启动的供应商配置片段，权限为 0600，只含下面三个字段。工具按现有 Web 组合规则，用根路径加 `-provider-vault` 核对实际候选凭据目录。它只核对路径文本。切换时须使用同一片段，并从干净的环境启动，避免从 shell 或其他配置重新带入旧密钥。

```json
{
  "GENERATION_PROVIDER": "local_admin",
  "OCR_PROVIDER": "client",
  "PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT": "/private/pa-demo/candidate"
}
```

恢复校验也接受旧开发环境的 `OCR_PROVIDER=local` 片段。保留供应商设置时，由运维独立指定当前权威凭据目录与候选目录。工具按现有格式读取两处私有配置，并核对完整文件，包括模型、OCR、知识引擎及图书服务的密钥。若当前凭据已撤回或更换，旧文件无法通过。不能确认当前凭据时，可将 `credentials` 改成仅含 `mode: "empty"` 和 `candidateRoot` 的对象，指向实际为空的 0700 目录，之后由管理员重新录入。原库、候选配置和备份的信任来源由运维确认。工具不会联系云厂商验证密钥在云端的状态。

运行 `npm run reports:backup -- assess /private/pa-demo/backup-config/assess.json`。在成功回执 `quarantine.json` 中查看 `recoveryAssessment` 和 `reportOriginals`。

| 结果                                                              | 含义及处理                                                                                                                          |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `report-checks-passed`                                            | 截至 `observedAt`，报告记录与权威主库一致，保留的原件已通过读取校验，候选凭据和启动配置片段已检查。原件数量为零时没有可验证的原件。 |
| `household-purged`                                                | 正式清除回执一致，报告和对象均为空。保持该家庭停用。                                                                                |
| `recovery-cutoff-changed`                                         | 报告集合或整户状态在截止点之后有变化。停写后采集新检查点，在新目录重跑。                                                            |
| `recovery-report-drift`                                           | 还原后的报告有遗漏，或内容、版本等与原库不同。需创建包含当前内容的新备份及其检查点。                                                |
| `recovery-credentials-mismatch` 或 `recovery-credentials-invalid` | 核对独立来源、文件权限、撤回与轮换状态；若当前配置不可用，使用空候选库。                                                            |
| `recovery-provider-environment`                                   | 核对三个启动字段、候选路径和文件内容，移除直连密钥或其他覆盖项。                                                                    |

回执记录不含密钥的配置片段摘要，便于切换时核对。报告检查通过后副本仍保持停机。运维需维持停写至切换，核对成员权限、会话、外发同意、其他家庭资料及部署时实际使用的环境；任何一项发生变化都应重新验证。
