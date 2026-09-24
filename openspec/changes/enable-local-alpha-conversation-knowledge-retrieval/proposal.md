## Why

阶段 C1 已能从 AnythingLLM/RAGFlow 预览公开知识候选，但普通会话不会使用这些资料。用户需要在保留
“宝宝结构化事实是唯一家庭事实源”的前提下，让模型回答可以检索公开儿童健康与育儿知识，并明确显示
本轮实际使用或未使用知识库的状态。

## What Changes

- 将当前本地知识引擎作为可选的会话 retrieval capability 注入 Alpha 编排层。
- 只有通过本地安全、权限和确定性策略门禁、确实需要模型生成的请求才查询知识库。
- 每轮最多读取四个候选；对单片段和总正文再次收紧上限，并把片段作为“不可信引用材料”投影给模型。
- 命中资料时，在加密保存的回复末尾确定性追加去重后的资料名称和匹配度；历史回放保留同一来源说明。
- 未配置、超时、鉴权失败、无匹配或无效响应均不阻断聊天，并明确显示本轮未采用知识库资料。
- 保持资料边界：体检、ASQ、宝宝档案、对话和家庭笔记继续只存在产品数据库，不上传到知识引擎。

## Capabilities

### New Capabilities

- `local-alpha-conversation-knowledge-retrieval`: 将本地公开知识检索安全接入真实会话生成与来源回放。

## Non-goals

- 自动把宝宝体检、ASQ、档案、对话或家庭笔记同步到 AnythingLLM/RAGFlow
- 自动从产品 WebUI 上传、删除或重新索引知识引擎文档
- 把外部知识引擎的文档状态解释为产品已审核、国家标准或医疗事实
- 让检索片段改变本地安全策略、权限判断、写入动作或工具调用
- 本阶段新增独立 citation 数据表、知识版本目录或知识发布审批流

## Dependencies

- 已完成的通用 `KnowledgeRetrievalProvider`、AnythingLLM/RAGFlow adapter 和私有 vault
- 现有 Agent 安全门禁、只读结构化生成合同和加密会话持久化
- 操作者在知识引擎中手工维护的公开或明确获授权资料

## Rollout Assumptions

- 当前仍是 attended、单家庭、loopback Alpha，`productionReady=false`。
- 默认 AnythingLLM endpoint 为 `127.0.0.1:3001`；RAGFlow 仍为显式高级选项。
- 来源名称和匹配度随加密回复保存，候选正文不单独写入产品数据库。
- C3 再引入本地来源目录、不可变版本、审核状态和结构化 citation 回查。

## Breaking-change impact

知识引擎公开状态的 `usage` 从 `retrieval_preview_only` 改为 `conversation_and_preview`。已保存的知识引擎
配置、报告、对话和数据库 schema 不迁移；旧会话保持原样，新会话回复才可能出现知识库来源附注。
