## Why

C3.1 已让管理员创建并发布受管知识资料，但生命周期仍停在“只增不减”：错误草稿无法删除，已发布或
已替代资料无法撤回，AnythingLLM 映射丢失后也没有检查或修复入口。更严重的是，当前白名单开关由
“是否仍有 published 版本”推导；撤回最后一份资料若沿用该逻辑，会重新允许 Workspace 中的手工文档
进入会话。

## What Changes

- 把本机知识目录升级为带永久治理开关、记录 revision 和同步状态的 v2，同时无损兼容现有 v1。
- 允许管理员永久删除尚未发布的 draft，并只在没有其他版本引用时回收内容寻址原件。
- 允许管理员撤回 published/superseded 版本：本机先停止采用，再精确脱离并永久删除 AnythingLLM 文档。
- 外部清理失败时保留可重试状态和精确映射，不谎报完全删除。
- 为当前 published 版本提供同步检查和索引重建；只复用精确受管文档，歧义时失败关闭。
- 发布前持久化可恢复的 `publish_pending` fence；远端成功而本地提交未知时沿用唯一身份恢复，且活动生命
  周期未完成时禁止静默切换知识引擎目标。
- 在 Alpha WebUI 显示中文业务状态与同步状态，并保持管理员可操作、其他家庭成员只读。
- 更新产品架构、需求、数据保留、provider matrix、traceability 和本地真实数据验收手册。

## Capabilities

### New Capabilities

- `local-alpha-knowledge-source-lifecycle`: 受管知识资料的草稿删除、撤回、AnythingLLM 精确清理、同步检查与重建。

## Non-goals

- RAGFlow 文档发布、删除或跨引擎迁移
- 后台批量任务队列、自动过期或定时重建
- 页码/表号级引用、claim 校验或生长标准计算器
- 编辑不可变知识版本，或撤回新版本后自动复活旧版本
- 清理 AnythingLLM 中无法唯一映射的手工文档或历史孤儿
- 家庭私有资料、家庭整体删除或备份介质的清除

## Rollout Assumptions

- 当前仍是 attended、单家庭、loopback Alpha；只有丈夫/admin 可执行变更。
- 固定 AnythingLLM 运行时支持官方 `update-embeddings` deletes 与 `system/remove-documents` API。
- catalog v1 在启动时原子升级为 v2；首次已有 published/superseded 映射会把治理开关置为 true。
- 外部永久删除必须在固定 ARM64 镜像上完成一次合成 canary 后才能算 attended 验收完成。

## Breaking-change impact

首次发布受管资料后，治理模式永久保持。即使当前 published 数量变为零，预览和会话也只得到“没有当前
可用受管资料”，不会退回采用 AnythingLLM 手工文档的 C2 legacy 行为。撤回记录保留最小审计元数据，
不会再次占用检索白名单；已完成外部清理的原件只在无其他版本引用时从活动本机对象目录回收。
