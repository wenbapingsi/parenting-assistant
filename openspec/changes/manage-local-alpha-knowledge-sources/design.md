## Context

AnythingLLM 适合负责文档解析、切分和向量检索，但不能成为产品的来源与版本权威。C3.1 以
WS/T 423—2022 一类公开标准为首个纵向切片，在不自研 RAG 引擎的前提下增加产品治理层。

## Ownership and flow

1. 管理员在 Alpha WebUI 选择 PDF、Markdown 或纯文本，并填写稳定 `sourceKey`、版本、发布机构、
   文号、日期和来源 URL。
2. 后端校验格式与 8 MiB 上限，计算 SHA-256，以只追加对象和不可变元数据创建 `draft`；该动作不连接
   AnythingLLM。
3. 管理员逐份点击发布并再次确认。后端从私有 catalog 读取并复核原件哈希，先调用
   `/api/v1/workspaces` 确认当前 Slug 实际存在，再查找是否已有该产品版本的唯一受管文档；没有时才用
   当前私有 vault 中的 AnythingLLM Key 调用 `/api/v1/document/upload`，同时传递 `addToWorkspaces`。
4. 上传成功后记录外部 location/name、Workspace 和发布时间，并把版本转为 `published`。同一
   `sourceKey` 原 published 版本转为 `superseded`，但原件和审计元数据保留。
5. retrieval adapter 仍从 AnythingLLM 取候选；Provider Admin 以受管外部别名映射回产品版本，仅保留
   当前 `published` 版本，并把模型可见名称改为产品标题与版本。

## Draft metadata recognition

- PDF 原件只发送给固定 loopback Docling；元数据预填只解析前 4 页并关闭表格结构模型，避免大 PDF
  为少量封面信息执行全篇精确表格分析。Markdown/TXT 由 Node.js 在本机按 UTF-8 读取。该快速通道不
  裁剪或改写之后保存、发布的完整原件。
- 规则层优先识别标准号、标题关键词、发布机构和发布/实施日期，并从去掉版本年份的文号派生稳定
  `sourceKey`，保证同一标准不同版本进入同一替代链。
- 管理员勾选独立模型辅助确认后，最多 160 条、30,000 字符的有界提取文字可发送给当前所选模型。
  模型每个非空字段必须引用本次 evidence line；失败只保留规则结果。
- 页面只写入当前为空的表单字段，不覆盖人工输入，不创建 draft，也不发布资料；最终值仍由管理员
  对照原件确认。
- 元数据接口为本机文档长任务保留 125 秒总期限：Docling 最多 90 秒，可选模型最多 25 秒；浏览器在
  155 秒兜底。普通 API 继续使用 30 秒默认期限，用户或请求正文不能修改这些上限。

## Local data model

每个版本保存：

- `versionId`：随机 UUIDv4；
- `sourceKey`：同一逻辑资料跨版本稳定的 slug；
- 类型、标题、版本、发布机构、文号、发布日期、实施日期和来源 URL；
- 原文件名、MIME、字节数、SHA-256 与内容寻址对象名；
- `draft | published | superseded`；
- published 版本的 AnythingLLM Workspace、外部 location/name 和本地 managed title。

元数据以原子 rename 写入独立 catalog 文件。原件按 SHA-256 内容寻址，同内容可复用一个对象；已创建
版本没有编辑 API。目录上限 256 个版本。

## Retrieval transition

- catalog 中没有 published 版本：保持 C2 legacy 行为，便于迁移现有手工测试资料。
- 至少一个 published 版本：AnythingLLM top-N 扩到 12，再映射、过滤并截回调用方原始上限。
- manual、draft、superseded 或无法映射的候选全部丢弃。
- 引擎不可用或没有受管匹配仍沿用 C2 的非阻断回答与明确来源状态。

## Trust and privacy boundary

浏览器只得到来源元数据、哈希和删减后的引擎映射，不得到本机对象路径或 API Key。只有管理员可以创建
与发布；其他活动家庭成员只能读取目录。上传确认明确禁止家庭私有资料。检索问题仍可能包含宝宝信息，
因此 AnythingLLM 内的 embedding/reranker 数据处理批准要求不变。

当前引擎的 targetId 可独立修正：WebUI 的 Key 留空时调用 target-only PATCH，后端从私有 vault 复制
原 Key 并原子替换 targetId；切换引擎仍要求新 Key。AnythingLLM 的 Workspace Slug 必须来自 URL/API，
不能用工作区显示名称代替。

## Failure semantics

- 相同 `sourceKey + versionLabel`：前端用当前目录提前提示；后端竞态门禁返回专用
  `knowledge_source_version_exists`，不读取/持久化第二份版本且不调用 AnythingLLM。
- 其他草稿校验/持久化失败：不调用 AnythingLLM，返回固定 `knowledge_source_invalid`。
- 未配置 AnythingLLM 或当前选择 RAGFlow：保留草稿，发布失败。
- 上传鉴权、限流、超时或无效响应：沿用 redacted provider 错误，草稿保持 draft。
- 元数据识别超过 125 秒：返回专用超时结果，不创建 draft、不改表单；不会误报为用户主动取消。
- 当前固定 AnythingLLM 版本的成功响应可能省略 `name`；adapter 只接受一个受限
  `custom-documents/<name>` location 和精确 managed title，并从 location 派生 name。
- 当前 vector-search 会在 title 有效时仍返回空字符串 `chunkSource`；retrieval adapter 忽略该空可选
  别名并使用非空 title，两个名称都为空时仍拒绝候选。
- Workspace Slug 不存在：在读取/上传文档前返回专用目标错误，草稿不变。
- 上游已接受但产品提交失败：重试先按精确 `[PAKB:<versionId>]` managed title 与受管文件名前缀查找
  唯一现有文档，再调用 `/workspace/:slug/update-embeddings` 挂载；不重复上传。多个匹配时失败关闭，系统
  仍不自动删除任何 AnythingLLM 文档。

## Deferred C3 work

C3.2 再增加页码/章节/表号 locator、结构化 citation 表与回答回查。数值型标准（例如儿童生长百分位表）
应在后续转换为版本化结构化数据和确定性计算工具，LLM 只负责解释结果。
