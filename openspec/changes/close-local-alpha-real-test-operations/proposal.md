## Why

阶段 B2/C2 的能力已经可以组合真实模型、真实报告和本地知识引擎，但操作者仍要分别启动 Alpha Web、
AnythingLLM 与 Docling，并在多个终端判断状态。阶段出口需要一个可重复的本地测试入口和 WebUI
可见的真实依赖状态，避免把“页面能打开”误当作完整链路就绪。

## What Changes

- 增加固定 Node.js 24 的本地测试栈命令，按 AnythingLLM → Docling → Alpha Web 顺序启动。
- 增加统一 status/doctor/restart/stop；停止按相反顺序尝试所有组件，并保留数据库、知识资料和配置。
- 让 Alpha 预检拒绝过期/临期本地证书，并提供只轮换 loopback TLS 对的显式续签命令。
- 增加只探测固定 loopback 端点的运行状态服务，不接收任意 URL，也不返回上游正文或密钥。
- 在登录后的 WebUI 显示 Alpha Web、AnythingLLM、Docling 三项状态及其核心/可选属性。
- 保留人工真实数据验收门槛：真实 ASQ-3、真实体检、无关文档和公开知识资料会话仍需人工完成。

## Capabilities

### New Capabilities

- `local-alpha-test-stack`: 统一管理并展示受监督本地真实数据测试栈。

## Non-goals

- 自动安装 Docker Desktop、Node.js、AnythingLLM 或 Docling 镜像
- 自动完成 AnythingLLM 首次管理员、Workspace、API Key 或知识文档配置
- 自动上传家庭资料到知识引擎
- 把端点可达解释为 OCR 准确率、知识质量、真实数据验收或生产就绪
- 删除数据库、AnythingLLM storage、provider vault、日志或私有 runtime bundle 中的非 TLS 文件

## Dependencies

- 既有受管理 Alpha Web lifecycle
- 既有 digest-pinned AnythingLLM 与 Docling Compose lifecycle
- 已实现的 B2 资料导入和 C2 会话知识检索

## Rollout Assumptions

- 仅限 attended、单家庭、loopback Alpha，`productionReady=false`。
- 操作者已经安装项目固定的 Node.js 24.18.0、npm 11 和 Docker Desktop。
- 首次镜像拉取与 Docling 模型加载可能较慢；命令不会隐式降低解析能力或切换云服务。

## Breaking-change impact

无数据库、provider vault 或 API 既有字段迁移。WebUI 新增认证后的只读状态请求；旧的分组件命令继续保留。
