# ASQ-3 与体检原件直传

此版本提供收件 API，适合在隔离部署以合成文件验收。一次成功确认会返回 `jobId`。下一阶段接入 Docling 处理和 Web 表单后，家长才能查看识别结果并保存草稿。

## 启用

先按现有报告对象运维方案配置正式原件读目录和独立 Unix writer，更新数据库到 0032。给 Web 与暂存服务设置 `PA_REPORT_UPLOAD_CONFIG`，值为同一份配置文件的绝对路径。配置父目录和暂存目录由运行用户持有，权限 0700；文件权限 0600。暂存目录独立于家庭密钥、正式原件、配置和 writer 的目录。以下为示例，主机名、命名空间和密钥需替换。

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

可复现的合成验收包含收件 API、实际网络 PUT、重复确认与 PG17 入队。运行 `npm run build` 后，使用已有 PostgreSQL 17 工具目录执行 `PA_J1_PG_BIN=/path/to/pg17/bin node scripts/ci-planned-host-transfer.mjs`。[协议与密文格式](../adr/0007-object-storage-and-provider-credentials.md#后续直传阶段-3)
