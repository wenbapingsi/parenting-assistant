# 知识资料目录的离线迁移演练

本工具将知识资料目录转存为加密对象，并可从对象还原一个能被现有知识目录服务打开的新目录。它适用于 PDF、Markdown 和纯文本原件。日常 Web 继续使用原目录。本批已使用合成参考资料演练。

## 准备

- 使用 Node 24.18.0，从仓库根目录运行。安装依赖后，`npm run knowledge:transfer` 会先构建所需工作区。
- 选取单独的演练目录与当前系统用户拥有的私有父目录。目录使用 0700，文件使用 0600。输入目录、目标目录、配置和密钥组各自独立，路径使用无符号链接的绝对路径。每次输出使用新目录。
- 为该知识目录指定并保留一个随机 UUID v4 作为 `catalogId`。使用独立保管的 PAF2 密钥组文件。密钥组采用已有字段 `activeKeyId`、`fingerprintKeyId` 和 `keys`。目标介质无需保存密钥。
- 采集前暂停该目录的写入者。源目录必须包含 `catalog.json` 和 `objects/`。v1 在内存中按现有升级规则转换为 v2，已撤回、已替代和发布中的 v2 记录沿用原状态。

## 转存

将以下演练配置存为私有文件。示例均为占位路径。

```json
{
  "sourceRoot": "/private/pa-demo/legacy-catalog",
  "output": "/private/pa-demo/transfers/run-01",
  "keyringFile": "/private/pa-demo/keys/knowledge.json",
  "catalogId": "69ec9b85-d094-43a8-8c14-f578e978bd05"
}
```

运行 `npm run knowledge:transfer -- export /private/pa-demo/config/export.json`。成功回执中的 `versions` 为资料版本总数，包括已撤回记录，`originals` 为仍被引用的不同原件内容数。将 `sha256` 和目录标识与迁移包分开保存。

工具核验每个被引用的旧文件，逐个原件加密写入并读回。相同字节只复制一次，恢复时会还原目录中需要的每个对象文件名。目录索引、版本、原始文件名、内容摘要及引擎文档标识均在加密内容中。完成前会再次核对原目录及其文件是否变化。

## 还原

```json
{
  "bundle": "/private/pa-demo/transfers/run-01",
  "output": "/private/pa-demo/recovery/catalog-01",
  "keyringFile": "/private/pa-demo/keys/knowledge.json",
  "catalogId": "69ec9b85-d094-43a8-8c14-f578e978bd05",
  "expectedSha256": "<单独保存的 64 位小写十六进制摘要>"
}
```

运行 `npm run knowledge:transfer -- restore /private/pa-demo/config/restore.json`。工具校验清单、目录标识和精确对象版本，解密后复核大小、内容摘要和媒体类型，并从暂存目录重新读取目录及原件。成功后才将其放到目标路径；还原目标使用 Web 当前支持的 v2 目录与明文原件格式，请按私有资料目录保管。

核对两次回执的版本数和原件数。在隔离环境验证同一引擎工作区仍能解析已发布且已索引的版本，已撤回和已替代版本继续被排除。待发布或待清理操作会保留原尝试和目标，供管理员按原流程核对。演练不会联系知识引擎，也不会上传、撤回或触发模型调用。

出现摘要、密钥、原件或目录状态不一致时，核对独立记录并选新输出目录重试。进程意外终止可能留下 `.knowledge-transfer-*` 暂存目录，或在最后发布时留下空目标目录。还原暂存区可能含明文，和目标目录采用相同的私有保管方式。仅消费有成功回执的目标。归档反映采集时点；后续资料替代、删除或撤回须反映到最新迁移包并复核后，才能安排切换。

## 导入 PostgreSQL

迁移 0030 创建空表，资料由部署操作员显式导入。以下命令用于隔离环境中的公共参考资料。先暂停来源目录的写入，按上文完成转存，独立保存导出回执的摘要和来源目录的业务修订号（v2 使用 catalog.json 的 `catalogRevision`，旧 v1 导出后为 1）。数据库需已应用 0030，使用数据库和 schema 的专属 migrator。支持本机 Unix 套接字或回环地址。

将下例中的占位值换为演练环境值，配置文件和口令文件权限均为 0600。为每个目录选择独立的对象存储位置，首次导入时目标路径尚未创建。

```json
{
  "connection": {
    "host": "127.0.0.1",
    "port": 5432,
    "database": "pilot_demo",
    "schema": "pilot_demo",
    "roles": {
      "migrator": "demo_migrator",
      "runtime": "demo_runtime",
      "issuer": "demo_issuer",
      "maintenance": "demo_maintenance"
    },
    "passwordFile": "/private/pa-demo/keys/db-password"
  },
  "catalogId": "69ec9b85-d094-43a8-8c14-f578e978bd05",
  "expectedRevision": 7,
  "bundle": "/private/pa-demo/transfers/run-01",
  "expectedSha256": "<独立保存的导出摘要>",
  "objectRoot": "/private/pa-demo/storage/catalog-01",
  "keyringFile": "/private/pa-demo/keys/knowledge.json"
}
```

运行 `npm run knowledge:postgres -- import /private/pa-demo/config/db-import.json`。成功返回 `imported`、目录修订号、版本数和不同原件数。用原配置重跑会重新校验数据库内容和对象，返回 `already-imported`。修订号冲突时，重新核对来源和目标的当前状态。导入中断后如已生成完整密文目录，可用同一配置重试；若中断时只留下空的目标目录且数据库尚无此目录记录，保留现场，将 `objectRoot` 指向同一私有父目录下一个全新路径，用原包重试。绑定或内容不符时应保留现场检查。若提示 `unsupported-catalog-text`，旧目录的文本中含有 PostgreSQL 无法表示的空字符或残缺 Unicode 字符。导入事务会回滚。保留原包，在来源副本中核对并修正字段，再转存并记录新摘要。

### 从数据库还原并验证

复制导入配置为 `db-restore.json`，删除 `bundle` 和 `expectedSha256`，增加 `"output": "/private/pa-demo/recovery/from-postgres"`，并将 `expectedRevision` 设为待还原的数据库目录修订号。目标目录必须是新路径。移走转存包后执行：

```sh
npm run knowledge:postgres -- restore /private/pa-demo/config/db-restore.json
```

成功回执为 `restored`。打开还原目录核对原件、版本与引用资格，按原流程核查未完成的发布或清理。日常 Web 继续使用原目录。最后一个版本释放原件时，数据库登记每个密文块的精确待清理版本；物理清理执行器另行接入。

停写期间配套保管数据库、绑定文件与完整密文目录，密钥组单独保管。绑定校验识别 PostgreSQL 实例、数据库和 schema。迁入另一套独立数据库时，从受信任且反映当前状态的迁移包重新导入。已有知识目录时，报告备份工具会返回 `knowledge-storage-not-in-report-backup`。0030 的降级仅允许空目录表；已导入资料时，保留现库，先隔离还原并核对，再安排前向修复。

## 校验 Web 读取结果

在隔离环境中完成上文的 PostgreSQL 导入后，可用同一份合成资料检查两种存储在 Web 下的读取结果。校验期间暂停两个目录的写入者和对象清理。旧文件目录自身没有目录 UUID，请按转存登记核对源路径与 `catalogId` 的对应关系。

复制 `db-import.json` 为权限 0600 的 `compare.json`，保留 `connection`、`catalogId`、`expectedRevision`、`objectRoot` 和 `keyringFile`。删除 `bundle`、`expectedSha256`，增加 `"sourceRoot": "/private/pa-demo/legacy-catalog"`。使用转存时的旧目录或对应的冻结副本。命令直接读取数据库行和绑定的密文目录，迁移包可以离线。

```sh
npm run --silent knowledge:compare -- /private/pa-demo/config/compare.json
```

| 退出码 | 结果        | 操作                                                                                                                                              |
| ------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | `matched`   | 两端在本次修订的可见版本、顺序、原件和引用查询上相符。                                                                                            |
| 2      | `different` | 查看 `differences` 中的 `versionId`、`field` 和 `kind`。如 `download.bytes`、`postgres-unreadable` 表示该版本在数据库侧保留的原件未能读回或校验。 |
| 3      | `stale`     | 核对来源、当前修订和停写状态后重跑。本次观察不提供字段差异。                                                                                      |
| 1      | `failed`    | 根据标准错误里的错误码检查配置、文件权限、数据库与对象目录绑定。                                                                                  |

`list.*` 表示 Web 列表里的公开字段或顺序。`download.*` 表示能否下载、文件名、媒体类型或文件内容。`citation.*` 表示引擎返回的文档名在指定工作区能否解析到同一版本。校验使用两端的文档名、发布别名和未知名称，不调用模型或 AnythingLLM。目录启用治理后，只有已发布、已索引、仍有原件且工作区匹配的版本能被引用。多个版本共享一个损坏的原件时，每个受影响版本都列出。如果所有原件都出现 `postgres-unreadable`，先核对密钥组与密文目录是否配套；`file-unreadable` 则优先检查源文件是否存在、权限是否为 0600、内容是否与登记相符。

回执只包含诊断字段、计数、修订号和版本 ID。CLI 使用部署操作员的私有配置并以只读事务访问数据库。日常网页继续使用文件目录，其成员登录和维护权限照常生效。
