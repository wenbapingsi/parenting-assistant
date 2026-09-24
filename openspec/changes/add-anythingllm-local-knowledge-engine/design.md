## Context

C1 已把外部 RAG 限定为“候选片段提供者”，但首个 RAGFlow runtime 不适合作为 ARM64 Mac 默认路径。
AnythingLLM 提供官方 ARM64 容器、内置 LanceDB、文档管理 UI 与 Developer API，可以缩短本地真实公开
知识资料测试路径。两种引擎的业务含义都是一个受限知识范围，只是外部标识分别为 Workspace Slug 与
Dataset ID。

## Component boundaries and message flow

1. 操作者通过专用 Compose profile 启动 AnythingLLM，在其 UI 完成初始化、Workspace 创建、公开资料
   上传和 Developer API Key 生成。
2. 丈夫/admin 在产品 WebUI 选择 engine，提交 Key 与 target；API 校验固定坐标后原子写入私有 vault。
3. 合成测试发送固定查询；人工预览发送用户测试问题。admin 从同一 vault snapshot 构造对应 adapter。
4. adapter 调用固定 loopback API，校验 bounded JSON 后归一为 `KnowledgeRetrievalResult`。
5. API 只向当前页面返回最多六条候选；对话 composition、宝宝档案和产品知识存储都不接收该结果。

## Data model and APIs

Vault knowledge entry 为 `{id, apiKey, endpoint, targetId}`；公开状态仅返回
`{engineId,label,configured,endpoint,targetId,targetLabel,engines,usage}`。旧的
`{apiKey,endpoint,datasetId}` 被解释为 RAGFlow，并在未修改时保持原文件可验证性。

管理 API 使用通用 `{engineId,apiKey,targetId,approvedForLocalKnowledge:true}`。预览响应使用
`{engine,targetId,total,chunks}`。AnythingLLM adapter 固定调用
`POST /api/v1/workspace/{slug}/vector-search`，body 只含 `query/topN/scoreThreshold`；RAGFlow 合同不变。

## Provider abstraction

`KnowledgeRetrievalProvider` 只暴露 provider、scope、候选片段、相似度、延迟和 correlation ID。它不
提供 chat、agent、写入或治理动作。AnythingLLM 的 title/chunkSource 映射为 document name；当上游
不提供稳定 document ID 时，adapter 只为本次候选生成确定性 SHA-256 标识，不把它解释为产品版本 ID。

## Security and privacy

- 两个 endpoint 都是代码拥有的 canonical numeric loopback origin，页面不能提交 URL/header。
- Key 只存后端 0600 私有文件，浏览器保存后清空；状态、错误和日志不回显 Key。
- response 限 2 MiB，查询、数量、片段、名称、ID、相似度和超时都有固定上限；拒绝重定向。
- Compose 只发布 `127.0.0.1:3001`、禁用 telemetry、使用 no-new-privileges 并丢弃 Linux capabilities。
- C1 只允许公开/获授权资料。外部引擎没有接入家庭删除流程，因此不得存家庭私有资料。

## Observability and failure handling

生命周期命令只输出服务状态和固定 endpoint，不输出文档、查询或 Key。连接、认证、限流、超时和无效
响应映射为固定 provider 错误。任何引擎失败都不自动调用另一个引擎，也不影响其他产品功能。

## Deployment and migration

Compose 使用官方 multi-architecture image 的不可变 manifest digest；数据位于 gitignored
`.local/anythingllm`，正常 `down` 不删除。`alpha:web` 生命周期保持独立。旧 RAGFlow vault entry 兼容
读取；没有数据库迁移，也不迁移引擎内部文档或索引。

## Alternatives and trade-offs

- 只保留 RAGFlow：检索能力强，但 ARM64 需要自行构建且资源较重。
- 从 pgvector 自建：可控，但仍需实现 ingestion、chunk 管理和调试 UI，偏离当前产品重点。
- LightRAG：支持 Apple Silicon，但图索引需要更多模型角色与自建管理面。
- Qdrant 单独使用：ARM64 友好，但它是向量数据库而非完整资料 ingestion/workbench。

选择 AnythingLLM 作为默认是为了缩短本地实验路径，不表示它已通过 C2 的来源治理或生产评审。
