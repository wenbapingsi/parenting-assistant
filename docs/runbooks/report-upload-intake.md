# ASQ-3 与体检原件直传

## 在 WebUI 测试

1. 登录后打开「宝宝档案」里的「ASQ-3 报告」或「健康体检」，进入「导入 / 新增报告」。
2. 选一份 PDF、JPG 或 PNG（最大 8 MiB）。阅读「后台预填」区的处理和保留说明，再点击「上传并后台预填」。启用这条路径需要本部署已配置直传，且管理员已选用本地 Docling。普通手工录入和原有的即时识别入口仍可使用。
3. 上传确认后可以关闭页面。用同一账号回到同类报告的录入页，在「我的待处理」报告列表点击「打开核对」。已识别的值会填进空字段，手填值会保留。未识别出字段、报告类型不符或解析失败时，可以对照手头的原件手填。未归档的收件从确认时起保留 24 小时。
4. 逐项对照原件后勾选核对声明，在 ASQ-3 表单点击「保存报告草稿」，在体检表单点击「保存草稿」。保存成功后，「查询已保存报告」会展开刚保存的那一份草稿。退出或切换账号后需要用原账号才能继续处理该收件。

若文件上传后页面没收到确认回执，先点「刷新收件」。在原页面打开同一份已签票的收件可以保留手填内容；打开其他收件前会提示是否替换。整页刷新会丢弃尚未保存的手填内容，重开收件后可重新核对。已传完的文件可以继续确认；文件还没传完且页面已关闭时，取消该待上传收件，再重新选文件上传。

## 启用

先按现有报告对象运维方案配置正式原件读目录和独立 Unix writer，更新数据库到 0035。给 Web 与暂存服务设置 `PA_REPORT_UPLOAD_CONFIG`，值为同一份配置文件的绝对路径。配置父目录和暂存目录由运行用户持有，权限 0700；文件权限 0600。暂存目录独立于家庭密钥、正式原件、配置和 writer 的目录。以下为示例，主机名、命名空间和密钥需替换。

```json
{
  "root": "/srv/pa-upload-stage",
  "namespaceId": "11111111-1111-4111-8111-111111111111",
  "publicOrigin": "https://uploads.example.test",
  "webOrigin": "https://family.example.test",
  "listenPort": 3481,
  "signingKey": "<独立的 32 个随机字节，base64url 无填充>"
}
```

`namespaceId` 与正式原件的 `PA_REPORT_BLOB_NAMESPACE_ID` 一致。`webOrigin` 与 Web 的 `PA_PUBLIC_ORIGIN` 一致。构建后运行 `npm run report-upload:serve`，由上传域名的 HTTPS 反向代理把 `/put/` 转发到此回环端口。禁用该路径的访问日志、请求体记录与代理缓冲，允许 8 MiB 加 16 字节的 PUT。保留浏览器 Origin、校验和与条件创建请求头。回收用的 `/retire` 仅需回环可达。每个暂存目录运行一个可写监听器。管理员在解析方式中选中本地 Docling 后，成员才能申请上传。新部署默认关闭此通道。

## 收件与清理

1. 客户端按 ADR-0007 使用独立 AES-GCM 密钥加密文件。提交 `POST /v1/report-uploads`，包含小写的操作 UUIDv4（与 AES-GCM 附加认证数据中的拼写一致）、报告及媒体类型、明文长度、密文 SHA-256（小写十六进制）、base64url 编码的密钥与 IV，并显式传入 `backgroundPrefillConsent: true`。家庭 API 使用现有会话及 CSRF。
2. 在 `upload.expiresAt` 前对返回的 `upload.url` 发送密文和返回的三个请求头。浏览器指定 `credentials: 'omit'`。回执丢失时查询 `GET /v1/report-uploads/{id}` 的 `uploaded`，已上传即可确认。暂存监听器离线时，恢复监听后可在剩余有效期内重发同一密文。相同操作重发使用原参数；重新选文件需重新加密并分配操作 UUID。
3. `POST /v1/report-uploads/{id}/confirm` 返回收件及任务 ID。`GET /v1/report-uploads` 列出本人待处理收件，`DELETE /v1/report-uploads/{id}` 取消。确认前票据有效 10 分钟；确认后可核对 24 小时。确认回执的 sourceVersion 是解析任务绑定的业务版本。家庭最多占用 16 个收件槽，每个原件至多 8 MiB。
4. 在 writer 运维环境同时指定 `PA_REPORT_OBJECT_WRITER_CONFIG` 与 `PA_REPORT_UPLOAD_CONFIG`，定时运行 `npm run report-upload:cleanup`。每次处理有限数量，到期即拒绝读取；物理删除需回收进程与两个监听器在线。单件出错继续处理其余对象，报告 failed 并以非零退出。未核销的账目最早 60 秒后可重领。部署时配置此调度，监控退出码和积压；计划迁移前完成清理。同机绑定变更需按既有 runbook 重新核验。

可复现的合成验收包含收件 API、实际网络 PUT、重复确认与 PG17 入队。运行 `npm run build` 后，使用已有 PostgreSQL 17 工具目录执行 `PA_J1_PG_BIN=/path/to/pg17/bin node scripts/ci-planned-host-transfer.mjs`。要从实际 Web 表单验收，在同一命令前另加 `PA_CI_REPORT_BROWSER="/path/to/chrome"`，指向本机 Chrome 或 Chromium 可执行文件。验收使用临时数据库、浏览器配置和合成报告。[协议与密文格式](../adr/0007-object-storage-and-provider-credentials.md#后续直传阶段-3)

## 后台解析和保存草稿

1. 在本机启动 Docling。若使用自定义端口，在 Web 服务和正式原件 writer 的启动环境设置同一 `PA_DOCLING_ORIGIN`（例如 `http://127.0.0.1:15002`）。两者分别负责即时识别和后台预填，默认均使用 `http://127.0.0.1:5002`。给正式原件 writer 和 worker 设置同一 `PA_REPORT_REVIEW_SOCKET`，使用独立的绝对 socket 路径，父目录权限 0700。writer 运行 `serve` 时打开该 socket。worker 使用单独的队列登录。
2. 按[后台任务账号](managed-postgres-migrations.md#后台任务账号与进程)设置 worker 的五个环境变量。普通部署由运维从已核实的部署记录传入**无密码**的预期地址及 schema，例如 `npm run worker:start -- deployment postgresql://family_worker@127.0.0.1:5432/family family_app`。地址和当前受限连接须指向同一目标。换机首次恢复须在 B 停写时设置独立保管的 `PA_HOST_TRANSFER_CUTOFF`，把子命令改为 `transfer <预期地址> <schema> <转移配置绝对路径>`。监督进程核对截止点后仅向 worker 传入队列连接和核对 socket。
3. 成员请求 `GET /v1/report-uploads/{id}/review` 获取核对版本、任务状态、解析结果以及候选字段。任务完成且结果为 `matched` 时可逐项采用或修改；`no_fields` 或 `type_mismatch` 时可手填。核对页应保留已经手填的值。
4. 确认对照过源文件后，提交 `POST /v1/report-uploads/{id}/draft`。请求包含 `expectedReviewVersion`、`reviewedAgainstSource: true`、`documentType` 及 `fields`。其中 fields 使用对应正式报告的完整 report 或 exam 结构。成功后按返回的 reportId 在原报告库打开草稿。回执丢失时重发相同提交；版本或内容冲突返回 409，重开核对后处理。
5. 含待核对候选或已保存回执的库须保留 0033，使用前向修复或停写时的成套备份恢复。在隔离环境可按本页开头的步骤测试两类报告的后台解析、保存及原件下载。

## 待核对提醒

在独立报告 writer 设置 `PA_REPORT_REVIEW_PUSH_ENQUEUE=true` 才会为新进入核对的报告入队。上传人须在该报告可核对前已为本次安装登记订阅。入队和模拟消费分别默认关闭。关闭消费时，家长仍可在「我的待处理」重开收件并保存草稿。当前演练使用合成安装和无网络的 APNs 模拟器。

在 Node.js 24.18.0、PostgreSQL 17 环境运行下面的命令。带 `--push-subscriptions` 的演练使用临时库核查订阅、并发投递和不同回执。完整演练在两个独立实例间复验停写、还原和重启。

```sh
npm run build
export PA_J1_PG_BIN=/path/to/pg17/bin
node scripts/ci-planned-host-transfer.mjs --push-subscriptions
node scripts/ci-planned-host-transfer.mjs
```

若需手工启动隔离实例，先准备本页的 writer、worker 队列账号和 `PA_REPORT_REVIEW_SOCKET`。停写并按[换机手册](planned-cloud-host-transfer.md#登记-a核对-b)保存最终转储、目录及独立截止点。本机合成演练也使用这一停写流程。

1. 同时在 writer 和 worker 监督进程的私有环境设置 `NODE_ENV=test`、`PA_REPORT_REVIEW_PUSH_MOCK=true`，分别注入同一独立保管的 `PA_HOST_TRANSFER_CUTOFF`。
2. 在 writer 设置 `PA_REPORT_REVIEW_PUSH_CUTOFF_CONFIG` 为本机转移配置的绝对路径，并设置与合成订阅一致的 `PA_REPORT_REVIEW_PUSH_ENVIRONMENT` 和 `PA_REPORT_REVIEW_PUSH_TOPIC`，例如 `sandbox` 和 `test.family.reminder`。运行 `npm run reports:writer -- serve`，等待就绪。worker 只领取该家庭、环境和应用主题的提醒，其他渠道的任务会继续排队。
3. 保持 Web 及其他写入进程停止，用监督进程运行 `npm run worker:start -- transfer postgresql://family_worker@127.0.0.1:5432/family family_app /private/transfer/b.json`，替换为已核实的无密码目标、schema 和配置。writer 会核对自己的数据库、原件目录和密钥，监督进程会核对队列数据库。任一核验失败，保持停写并核对各组件。正常业务 `deployment` 模式只用于 F4。A 的最终截止点用于 B 首次接手。B 消费后如需重启模拟投递，先在 B 再次停写并制作新的完整转储，用 `web:host-transfer -- capture` 登记并独立保管新截止点，再用它依次重启 writer 和 worker。
4. 结束模拟消费时停 worker，清除两个进程的 `PA_REPORT_REVIEW_PUSH_MOCK` 后按原 F4 流程启动。如需停止新增提醒，同时将 writer 的 `PA_REPORT_REVIEW_PUSH_ENQUEUE` 设为 `false`。已接受的尝试保持完成，未知结果保留待核对。
