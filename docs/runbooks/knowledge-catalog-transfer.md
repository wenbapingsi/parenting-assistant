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

回执只包含诊断字段、计数、修订号和版本 ID。CLI 使用部署操作员的私有配置并以只读事务访问数据库。默认配置的网页继续使用文件目录，其成员登录和维护权限照常生效。

## 在测试 Web 切换读取来源

准备一套隔离的本地 Web 测试环境，先用上文的 `knowledge:compare` 核对合成资料。Web 的登录账号和知识引擎配置仍来自这套测试环境。新开关只影响公共知识目录；宝宝档案、体检及 ASQ-3 继续使用各自的仓储。

1. 为读取服务创建专属的 0700 目录，例如 `/private/pa-demo/socket`。复制数据库导入配置为权限 0600 的 `reader.json`，保留 `connection`、`catalogId`、`expectedRevision`、`objectRoot`、`keyringFile`。删除 `bundle` 和 `expectedSha256`，新增 `"socketPath": "/private/pa-demo/socket/knowledge.sock"`。socket 使用新路径。数据库口令、密钥组和密文目录只配置给读取服务。
2. 在隔离环境仓库根目录运行以下命令。读服务验证数据库及对象目录后输出 `{"status":"ready"}`。保持此终端运行。

   ```sh
   npm run --silent knowledge:web-reader -- /private/pa-demo/config/reader.json
   ```

3. 在另一个终端给该环境现有的 Web 进程设置以下变量，按其原启动方式重新启动。UUID、修订号与上一步完全一致，两个进程使用同一个本机用户。此模式使用本地 Web 的 `development` 配置与 `local_admin` 供应商管理方式。

   ```sh
   export PA_KNOWLEDGE_READ_MODE=postgres-test
   export PA_KNOWLEDGE_READ_SOCKET=/private/pa-demo/socket/knowledge.sock
   export PA_KNOWLEDGE_READ_CATALOG_ID=69ec9b85-d094-43a8-8c14-f578e978bd05
   export PA_KNOWLEDGE_READ_REVISION=7
   ```

4. 登录后打开「知识资料」，核对列表上方显示「PostgreSQL 测试目录 · 只读」。打开一个有多个版本的资料，下载保留的原件。知识待办可查看；导入、发布和撤回在此模式关闭。可通过知识检索预览或会话测试引用；沿用原有引擎、工作区和模型配置，只有被当前治理规则接纳的检索结果能作为引用。系统管理员配置引擎时继续受目录已有的工作区绑定约束。
5. 切回时设置 `PA_KNOWLEDGE_READ_MODE=file` 并重启测试 Web。文件模式读取本环境原来的文件目录，随后可用 Ctrl-C 停止独立读服务。两种存储各自保存自己的资料，切换不会复制变更。

若页面提示「目录读取失败」，先检查读服务是否运行、两个进程的 socket 路径、目录标识和修订号是否一致。数据库目录修订前移后，重新核对目录；要测试新修订时，同步更新两个进程的预期值并重新启动。若仅某一版原件不可读，核对其密文分块和密钥。目录切回文件模式即可继续原来的资料维护。

## 在测试 Web 保存并重开草稿

使用上节已导入 0030 的隔离测试目录。可以使用合成的 PDF、Markdown 或纯文本资料，单文件上限 8 MiB。

1. 停止该测试目录的读服务，在其私有 `reader.json` 中加入 `"access": "drafts"`，保留原来的目录 ID、`expectedRevision` 和 socket 路径。按上节命令重新启动目录服务。
2. 将测试 Web 的 `PA_KNOWLEDGE_READ_MODE` 改为 `postgres-draft-test` 并重启。两侧填相同的起始修订号；在草稿模式下它是读取下限。此后保存草稿及重启均可沿用该值。
3. 以系统管理员登录「知识资料」，选择参考资料原件，填写标题、资料标识、版本和发布机构，确认资料可用于知识库，保存为草稿。使用管理员账号重新打开页面，在列表中找到该版本，核对信息并下载原件。可用 `shasum -a 256` 比对上传与下载文件。草稿保存到测试目录，只有显式发布才会把资料传给知识引擎。
4. 若提示版本已存在或保存结果不明，先刷新列表，按资料标识和版本查找并核对下载内容，再决定是否重试。两项并发保存发生修订冲突时，刷新后只重试尚未保存的项。

要将新增草稿带回文件存储，先停止该目录的写入。使用上文的部署操作员连接，在配置的 schema 内查询 `SELECT catalog_revision FROM local_pilot_knowledge_catalogs WHERE catalog_id = '69ec9b85-d094-43a8-8c14-f578e978bd05';`，把示例 UUID 换为当前目录。按「从数据库还原并验证」用此修订号还原到新目录，核对版本与原件后再切换。直接把模式改回 `file` 会打开原有文件目录，新增草稿仍保存在 PostgreSQL 与其配套对象目录中。现有的 `postgres-test` 仍以固定修订提供只读访问。

## 在测试 Web 发布草稿并验证会话引用

使用已导入 PostgreSQL 的隔离目录、一份获准用于知识库的参考资料，以及现有的 AnythingLLM 工作区。首次测试可选择一份含有独特短句的合成文档，方便在回答里核对来源。

1. 在上一节的私有 `reader.json` 中把 `access` 设为 `"publish"`，并在测试 Web 中设置 `PA_KNOWLEDGE_READ_MODE=postgres-publish-test`。保留两侧匹配的目录 ID、socket 和起始修订号，分别重启测试目录服务和测试 Web。
2. 以系统管理员登录，确认知识引擎已配置成预期的 AnythingLLM 工作区。打开「知识资料」，在资料列表中找到目标草稿，核对标题与版本，点击发布并确认发送原件。该资料标识已有生效版本时，继续使用现行版本；这个入口仅供首次发布。
3. 待目录显示已发布后，以家庭成员身份打开「AI 助手」，询问一个该文档确实覆盖的问题。命中资料时，回答的「参考知识库」应列出相同的标题和版本。可在检索预览中先核对命中结果；回答还需要已配置且可用的生成模型。
4. 若提交中断，先刷新目录。显示待核对时，使用该版本的核对操作。系统在原工作区找到唯一匹配、且已经加入工作区的文档才会完成登记。查无文档、尚未加入工作区或存在多个候选时，保留待核对状态，可到 AnythingLLM 检查该工作区的文档；反复点击核对不会再次上传原件。首次发布尝试会开启目录的引用筛选，此后会话只接纳匹配到已发布、已索引版本的召回结果。首次尝试之前沿用原来的知识引擎检索行为。若引擎始终没有收到原件，网页核对不会补传，资料会继续显示待核对。

切回先前模式时按上一节保留目录和对象。切换本地存储模式不会撤回已送达 AnythingLLM 的文档。
