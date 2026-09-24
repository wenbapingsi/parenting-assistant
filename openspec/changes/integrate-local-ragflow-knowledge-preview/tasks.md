## 1. 开源方案与边界

- [x] 1.1 对比 RAGFlow、Dify、Haystack/pgvector、FastGPT 与 LlamaIndexTS 的官方仓库、许可证和集成边界
- [x] 1.2 记录 RAGFlow 作为可替换索引/召回引擎、产品数据库作为知识治理事实源的 ADR

## 2. RAGFlow adapter

- [x] 2.1 定义 provider-neutral 知识检索请求、片段和结果合同
- [x] 2.2 实现官方 `/api/v1/retrieval` 严格子集、固定 dataset、bounded response、timeout/abort 和错误映射
- [x] 2.3 覆盖请求 envelope、跨 dataset 拒绝、鉴权、超时和 endpoint 约束测试

## 3. 本地 Alpha 配置与预览

- [x] 3.1 扩展本地私有 vault，独立保存并恢复 RAGFlow Key、loopback endpoint 和 Dataset ID
- [x] 3.2 增加 redacted state、丈夫/admin 配置、合成连接测试和成员可用的只读检索预览 API
- [x] 3.3 在 WebUI 增加知识库 C1 面板、Key 清空、配置状态、连接测试和最多 6 条片段预览
- [x] 3.4 明确 C1 预览不进入聊天、不写宝宝档案、不形成已发布知识

## 4. 文档与验证

- [x] 4.1 更新产品架构、需求/spec、provider matrix、traceability 和本地运行手册
- [x] 4.2 运行 focused tests、typecheck、lint、format、OpenSpec strict 和完整测试
- [ ] 4.3 操作者启动独立 RAGFlow 后，用一份非家庭私有的公开标准资料完成 attended WebUI live preview
