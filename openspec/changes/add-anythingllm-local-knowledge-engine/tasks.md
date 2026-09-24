## 1. Provider 与兼容配置

- [x] 1.1 实现 AnythingLLM Workspace vector-search 严格 adapter 和单元测试
- [x] 1.2 将 retrieval scope、vault 与管理 API 泛化为 engine/target，并兼容旧版 RAGFlow vault
- [x] 1.3 保留 RAGFlow adapter 并验证双引擎固定 endpoint、错误和 Key redaction

## 2. WebUI 与本地 runtime

- [x] 2.1 在知识库 C1 面板增加 AnythingLLM/RAGFlow 切换和目标字段动态校验
- [x] 2.2 增加官方 ARM64 镜像 digest-pinned loopback Compose profile
- [x] 2.3 增加 up/down/doctor/status/logs 生命周期命令和零家庭数据测试

## 3. 文档与验证

- [x] 3.1 更新 ADR、产品架构、需求/spec、provider matrix、traceability 与本地运行手册
- [x] 3.2 运行 format、typecheck、lint、完整测试和 OpenSpec strict
- [ ] 3.3 在 ARM64 Mac 启动真实容器，完成首次设置、公开资料上传、连接测试和 WebUI 检索预览
