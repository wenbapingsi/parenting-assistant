## Why

阶段 C1 已有 RAGFlow adapter，但官方运行栈对 Apple Silicon 本地测试过重，且没有官方 ARM64 镜像。
项目需要一个无需自行构建镜像、可以在当前 ARM64 Mac 上快速上传公开育儿资料并调试召回的默认引擎，
同时不能丢弃已经完成的 RAGFlow 高级检索能力。

## What Changes

- 引入 MIT 许可的 AnythingLLM 作为 ARM64 本地默认知识引擎，使用其内置 LanceDB、文档 UI 和官方
  Workspace `vector-search` API。
- 将 C1 配置从 RAGFlow 专用 Dataset 改为通用 engine + target：AnythingLLM 使用 Workspace Slug，
  RAGFlow 使用 Dataset ID；现有旧版 RAGFlow vault 可兼容读取。
- WebUI 支持两种引擎切换、私密 Key 配置、固定合成测试和最多六条瞬态检索预览。
- 增加固定 loopback、按 manifest digest 固定的 AnythingLLM Compose profile，以及
  `up/down/doctor/status/logs` 命令；正常停止保留资料。
- 保持 C1 边界：任何检索片段都不进入聊天、不写宝宝档案、不成为已审核知识或引用。

## Capabilities

### New Capabilities

- `local-alpha-anythingllm-engine`: ARM64 默认 AnythingLLM runtime、严格 adapter、双引擎配置和预览。

## Non-goals

- 在 C1 自动把资料上传到 Workspace，或从 RAGFlow 自动迁移文档/索引
- 将 AnythingLLM chat、agent、用户体系或数据模型作为产品 Agent/治理事实源
- 上传宝宝体检、ASQ、对话、家庭笔记或其他家庭私有资料
- 把召回片段自动放进真实模型请求，或在没有本地版本审核时生成可信 citation
- 自动启动/停止 AnythingLLM 作为 `alpha:web` 的隐式副作用

## Dependencies

- Docker Desktop 与 Compose v2/v5；官方 AnythingLLM 多架构镜像可下载
- AnythingLLM 首次本地初始化、专用 Workspace、公开资料与 Developer API Key
- 现有 owner-only local provider vault、C1 retrieval contract 和 WebUI admin session

## Rollout Assumptions

- 当前只用于 attended、单家庭、单机 Alpha，`productionReady=false`。
- 默认 endpoint 固定 `127.0.0.1:3001`；RAGFlow 继续固定 `127.0.0.1:9380`。
- 引擎不可用只使连接测试/预览失败，不影响宝宝档案、报告或聊天。
- C2/C3 在任何模型注入前实现本地来源、不可变版本、审核发布与 citation 回查。

## Breaking-change impact

管理 API body 从 `{apiKey,datasetId}` 调整为 `{engineId,apiKey,targetId}`，响应从 RAGFlow 专用字段调整
为通用 engine/target 与引擎目录；当前 API 仅供同仓库 Alpha WebUI 使用。磁盘 vault 对旧版 RAGFlow
结构保持兼容读取，下一次保存写入通用结构。RAGFlow adapter、endpoint 和已有 Dataset 保持可用。
