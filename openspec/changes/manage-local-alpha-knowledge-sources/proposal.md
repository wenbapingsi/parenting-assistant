## Why

C1/C2 已能连接 AnythingLLM 并在会话中检索，但知识资料仍需在外部 UI 手工上传，产品不知道资料的
来源、版本、审核状态或替代关系。用户需要从 Alpha WebUI 上传公开标准，并确保只有明确发布的当前版本
可以进入模型回答。

## What Changes

- 在本机建立产品拥有的知识来源目录，保存原件哈希、来源元数据和不可变版本。
- 在 Alpha WebUI 增加 PDF/Markdown/纯文本上传表单；上传只创建待审核草稿，不调用知识引擎。
- 保存前可用本机 Docling/文本读取自动识别标题、稳定标识、类型、版本、发布机构、文号和日期；可选
  模型只读取有界提取文字，结果只预填空字段。
- 管理员显式确认发布后，通过 AnythingLLM 官方 API 上传原件并直接加入当前 Workspace。
- 发布前校验 Workspace Slug；兼容当前上传响应，并在不确定提交后的重试中复用唯一现有受管文档。
- 同一 `sourceKey` 的新版本发布后，旧发布版本标为 `superseded`。
- 首份受管资料发布后，会话和预览只接受目录中当前 `published` 版本，过滤手工文档和已替代版本。
- 保持家庭私有资料隔离，并更新架构、需求、provider matrix、traceability 和本地验收手册。

## Capabilities

### New Capabilities

- `local-alpha-knowledge-source-governance`: 公开知识资料的本机草稿、不可变版本、审核发布、引擎映射和检索白名单。

## Non-goals

- 上传宝宝体检、ASQ、档案、对话或家庭笔记
- RAGFlow 文档发布、远程知识引擎或自动引擎迁移
- 页码、章节、表号级 citation 定位
- 把生长标准数值表转换成确定性百分位/标准差计算器
- 编辑已保存版本、物理删除原件或自动清理 AnythingLLM 中的不确定上传
- 生产级对象存储、多家庭权限、专家审核或互联网自动抓取

## Rollout Assumptions

- 当前仍是 attended、单家庭、loopback Alpha，`productionReady=false`。
- 只允许公开或明确获授权资料；单份原件最大 8 MiB。
- 产品目录原件保存在独立 0700 本机目录，目录和对象为 0600；AnythingLLM 继续拥有解析、切分、
  embedding 和索引。
- AnythingLLM 上传成功但产品最终记录失败时可能形成外部孤儿文档；重试会按产品版本唯一标识复用并
  挂载该文档，不自动删除或重复上传。

## Breaking-change impact

没有数据库迁移。首次发布受管资料前，既有 C2 手工 Workspace 资料仍可检索；首次发布后启用产品发布
目录白名单，未受管的手工文档和旧版本不再进入 Alpha 预览或会话上下文。原 AnythingLLM 文档不会被
自动删除。
