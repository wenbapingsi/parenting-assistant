## 1. Agent 与会话编排

- [x] 1.1 在本地安全/权限/策略门禁后增加有界、可选的知识检索
- [x] 1.2 将候选作为不可信独立上下文投影并增加提示注入防护说明
- [x] 1.3 对检索成功、无匹配、不可用和生成回退生成确定性来源附注
- [x] 1.4 将来源附注沿用现有加密 reply 保存并验证历史回放兼容性

## 2. Composition 与 WebUI

- [x] 2.1 让本地 Provider Admin 同时提供 generation 与当前知识引擎 retrieval capability
- [x] 2.2 更新 composition binding proof，禁止误绑其他 knowledge provider
- [x] 2.3 将 WebUI C1 文案升级为 C2，并明确会话使用、最多四片段和宝宝资料隔离

## 3. 文档与验证

- [x] 3.1 更新产品架构、provider matrix、traceability 和本地测试手册
- [x] 3.2 运行 format、typecheck、lint、目标测试、完整测试和 OpenSpec strict
- [ ] 3.3 使用一份公开测试文档完成真实 AnythingLLM 上传、预览和会话来源附注验收
