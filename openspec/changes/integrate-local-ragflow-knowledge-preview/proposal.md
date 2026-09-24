## Why

阶段 B 已经让本地 Alpha 能维护宝宝档案并使用真实模型，但系统只有 citation 合同，没有实际
知识库引擎。若从向量切分、索引、混合召回和检索调试界面全部自研，会延迟儿童健康标准和育儿
方法资料进入可验证测试的时间，也会把产品团队精力从业务 Schema、来源审核和版本治理上移开。

阶段 C1 先接入成熟开源 RAG 引擎，同时保持“引擎负责解析/索引/召回，产品负责来源/版本/审核/
权限/引用”的边界。

## What Changes

- 选定 Apache-2.0 的 RAGFlow 作为首个可替换知识检索引擎，不把 Dify 工作流或 RAGFlow assistant
  作为产品 Agent。
- 新增 provider-neutral `KnowledgeRetrievalProvider` 和 RAGFlow `/api/v1/retrieval` adapter，严格限制
  请求、响应、数据集、片段数量、大小、超时和错误映射。
- 在本地私有 provider vault 中独立保存 RAGFlow API Key、固定 loopback endpoint 和 Dataset ID；
  API 与页面永不回显 Key。
- 在 WebUI 增加配置、无家庭数据的合成连接测试，以及只读检索预览，方便优化资料切分和召回。
- 检索预览不进入聊天、不写入宝宝档案、不形成已发布知识版本；后续 C2/C3 再实现来源目录、不可变
  版本、审核发布、引用校验和回答注入。
- 更新产品架构、需求/spec、provider matrix、traceability 和本地测试手册。

## Capabilities

### New Capabilities

- `local-alpha-knowledge-engine`: 本地 RAGFlow 的可替换 adapter、私有配置、连接测试与只读检索预览。

## Non-goals

- 自动安装或内嵌启动 RAGFlow 的完整 MySQL/MinIO/Redis/Elasticsearch 栈
- 把 RAGFlow 当作来源真相、家庭权限系统、审核系统或对话 Agent
- 在 C1 将检索片段自动加入真实模型上下文
- 自动抓取网页、自动发布知识、自动医疗结论或绕过妻子/家庭主理人审核
- 在外部知识引擎中保存宝宝档案、体检、ASQ、对话或其他家庭私有资料

## Rollout Assumptions

- 操作者独立运行并管理 RAGFlow；当前 adapter 只接受 `http://127.0.0.1:<port>`，默认端口 9380。
- 本地 Alpha 继续为 attended、单家庭、`productionReady=false`。
- 若 RAGFlow 未启动、未配置或返回无效内容，知识预览失败，不影响现有档案与聊天功能。
