# 从 A 服务器计划搬到 B 服务器

已使用的家庭部署换机时，先让公网入口进入维护状态，保存 A 最后一次成功写入后的整套数据，在独立的 B 核验，再将流量交给 B。首次空库上云可直接配置供应商并上传资料。同机仅替换 Web 程序请使用[同机重部署流程](local-real-text-alpha.md#在同一台服务器上重新部署-web)。

本流程覆盖单家庭 PostgreSQL 17、库内或本地密文对象目录中的报告原件、Web 文件知识目录、供应商凭据目录，以及可完整离线复制的知识引擎目录。已启用 0030 PostgreSQL 知识目录的实例会在登记时收到 `unsupported-knowledge-store`。这种目录的对象标记还绑定原集群身份。外置向量服务、云对象存储和引擎重建需单独验证其完整状态后才能切换。

## 准备与停写

1. 保留相同的应用版本、公开 HTTPS 域名、通行密钥 RP ID、数据库角色、业务 schema 及对象存储的逻辑命名空间。在 B 预置四个原角色、数据库所有者与 CONNECT 授权、public 模式的访问权限，并准备独立的 PostgreSQL 17 空库及私有卷。普通转储不会创建集群角色或还原已有库的库级授权。[数据库平台准备](managed-postgres-migrations.md#平台准备)可以更换实例 IP、监听端口、数据库连接地址与数据库登录密码。
2. 在 A 通过 Web 记下最后一次已保存记录的标识、一个已删除样例，以及已发布知识的标题和版本。记录最终要验证的原件。确认同一家庭的两个账号能登录，分别访问各自的普通私聊。
3. 已启用报告直传时，暂停签发新地址，完成或取消待确认上传，等签发的上传地址到期，运行原件清理直至登记成功。若返回 `upload-reconciliation-required`，检查未决收件和清理账本。已确认且仍保留的收件原件随正式报告原件一起校验。
4. 公网反向代理切入维护，排空在途请求，关闭业务入队，停止 A 的 Web、worker 领取、原件写入服务、知识引擎及其他可写进程，等待在途任务结束或确认原执行者已停止。数据库保持可供备份账号读取，停写持续到切换结束。实际部署若用独立向量库或单独存储卷，先核对它们是否在本次支持范围内。
5. 在受限目录中生成原库的完整 PostgreSQL 自定义格式转储，并保存同一停写时点的原件目录、知识目录、供应商凭据及 AnythingLLM 的完整持久状态。现有 Compose 把引擎存储和私有配置分别挂载到 `/app/server/storage` 与 `/app/server/.env`。单独保管完整历史 PAF2 密钥、指纹密钥和认证密钥。目录归档应保留相对路径、文件字节及私有访问权限。[引擎挂载](../../infra/compose/docker-compose.local-anythingllm.yml)

以下例子使用 PostgreSQL 服务名，连接口令由运维私有配置提供。备份角色在事务中须可无行过滤地读取业务表与序列，Web 仍使用原运行角色。A 使用可读取全部业务行的备份身份，B 的还原身份须能在空库按原角色还原所有者、函数、权限和 RLS。

```sh
umask 077
PGSERVICE=family_source pg_dump --format=custom --file=/private/transfer/family.dump
shasum -a 256 /private/transfer/family.dump
```

## 登记 A，核对 B

下列配置文件仅供离线运维使用。配置及转储使用 0600，目录使用当前用户拥有且无符号链接的 0700 路径。在 A 和 B 分别填写本机的路径和备份账号连接，逻辑 schema 与入口保持一致。只用库内报告原件时，`reportsRoot` 填 `null`。供应商和文件知识目录分别沿用 `secretRoot` 同级的 `-provider-vault` 和 `-knowledge-catalog`。

```json
{
  "databaseUrl": "postgresql://backup_reader:<private>@127.0.0.1:5543/family",
  "schema": "family_schema",
  "secretRoot": "/private/family/bundle",
  "reportsRoot": "/private/family/report-objects",
  "engineRoot": "/private/family/anythingllm",
  "dumpFile": "/private/transfer/family.dump",
  "publicOrigin": "https://family.example.test"
}
```

在 A 登记停写状态。若输出 `report-reconciliation-required`，先按原件运维步骤核对在途上传和待清理对象。若输出 `unregistered-report-object`，保留现场并核实额外目录或版本的来源，避免把已删除资料的残留原件带入 B。完成处理后，在新的停写截止点重新生成转储并登记。[原件对账](report-object-storage-operations.md)

将输出的核对值和上一步的转储 SHA-256 保存在与转储和 B 配置分开的可信位置，保留 A 的停写副本。转储、凭据和引擎快照通过私有加密介质传送。

```sh
npm run --silent web:host-transfer -- capture /private/transfer/a.json
```

在 B 先核对收到的转储 SHA-256 与 A 独立保留的值一致，然后在全新空库中还原已登记的转储，将各持久目录恢复到 B 的本地卷，在 B 的私有 bundle 中更新 `database-url` 为 B 的运行账号连接，再配置 B 自己的证书与私有套接字。此时 B 的公开入口仍处于维护状态，Web、引擎和后台写入服务继续停机。将 A 独立保存的核对值作为 `PA_HOST_TRANSFER_CUTOFF` 注入 B 的运维环境。

```sh
pg_restore --exit-on-error --single-transaction --dbname=service=family_destination /private/transfer/family.dump
npm run --silent web:host-transfer -- verify /private/transfer/b.json
```

运行 `verify` 成功输出 `verified`，表示所列存储的状态与 A 已登记的截止点吻合。核对失败时，按错误对应的组件检查原库转储、密钥、资料或引擎目录，保留 A 及当前证据。源库物理 OID 和卷 inode 会随换机改变，A 的同机登记值仅适用于 A。

转储包含后台任务与每次尝试的调用意图和回执引用。worker 账号名及其限定授权须在 B 正确还原。曾登记意图的尝试即使仍显示运行中，也可能已在 A 发出。若只有更早的转储或缺少 A 独立保存的最终截止点，请保持 B 的 worker 关闭。

## 隔离验收与放行

B 侧数据核对通过后，启动 B 的私有写入服务和知识引擎，在 B 的已核实环境登记其自己的同机绑定，然后从 `web:redeployment -- start-existing` 启动 Web。测试客户端通过私有入口访问 B，浏览器仍使用原公开域名和可信证书；公网代理继续维护。测试应断开对 A 的数据库、服务和本机文件的访问。

- 两名成员分别用原账号登录，打开共享宝宝档案、成长日志、玩具、图书及相关事件。核对最后保存的记录存在、已删除记录继续缺席、双方的普通私聊相互隔离。
- 用获准账号打开原体检和 ASQ-3 报告，逐字节比较下载的代表性原件。核对知识资料原件和当前发布版本。
- 确认已配置的供应商可用，并新建一条会话，要求使用一份指定的已发布资料，核对知识检索能返回原工作区中的内容、标题与准确版本。检索失败时保持维护，恢复或按既有流程重建并重新核对索引。
- 验收通过后仅放行 B，由家庭成员保存并重开一条新记录。正式写入发生前可以恢复 A 服务并将入口切回 A。B 接受成员新写入后，须先保全并核对 B 的新增数据再安排回切。

会话登录和检索本身就可能产生写入，首次 `verify` 应在启动 B 的这些服务前完成。如果重新还原以排查故障，使用另一个空候选库和空目录，按同一 A 截止点重验。保持 A 的原件及数据库，直到切换后的业务核对完成。

### 后台任务的交接

1. 在 B 所有服务停写时，用受信运维进程调用 `verifyWorkerTransferCutoff(configPath, expectedCutoff, {databaseUrl, schema})`。这里的连接地址使用 B 的受限 worker 账号。核对会比较目标主机、端口、数据库、连接参数和 schema，以及完整转储与业务状态；运维进程保管备份账号、截止点和密钥目录。
2. 通过私有入口验证 B 的业务数据，确认 A 已隔离，随后只在已核实的 B 上启动 worker。若在放行前换了转储、数据库、配置或恢复点，应丢弃之前的启动许可，从停写副本重新核对。源库和目标库独立，必须由运维确保只有一方接单。
3. 用原发起成员查询任务。已完成的结果引用应相同；已排队任务可领取；在途任务须等数据库记录的租约到期。已登记调用意图的任务随后转为待核对。取得唯一匹配原目标与操作的回执，可以完成；取得最终未执行证据且能排除旧执行者迟发，才可重新排队。
4. 回滚前先停止入队和 worker，保存 B 自放行以来的新增记录，包括待核对任务。含任务时保留 0031 队列表和尝试表。[worker 配置](managed-postgres-migrations.md#后台任务账号与进程)

### F9 提醒的隔离演练

先停止 A 的入队、消费和所有持钥 writer，保存含订阅代次、撤回、每次投递起点与回执的最终转储。A 有已接受或未知的回执时，B 仍须保留这些尝试。

在 B 的私有目录恢复转储、原件和完整历史密钥，用独立保管的最终截止点执行 `verify`。如启用模拟消费，先在 B 保持停写时启动持钥 writer，再通过 `worker:start -- transfer` 启动受限 worker。两者须在普通 Web 登录或其他写入发生前各自完成截止点核验。B 可处理仍有效的待发提醒。已接受的任务保持完成，丢回执的任务继续待核对，轮换或撤回的地址不会再用于新的投递。具体开关和双机合成演练命令见[待核对提醒](report-upload-intake.md#待核对提醒)。
