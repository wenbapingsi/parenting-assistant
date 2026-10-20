## 1. 统一本地测试栈

- [x] 1.1 增加固定 Node.js 24 的 up/status/doctor/restart/stop 命令和有界状态输出
- [x] 1.2 验证启动/停止顺序、部分停止失败继续执行、固定端点和数据保留边界
- [x] 1.3 增加本地 TLS 到期预检与显式、可回滚的 127.0.0.1 证书续签命令

## 2. WebUI 运行状态

- [x] 2.1 增加认证后的固定 loopback readiness API 与严格公开响应 schema
- [x] 2.2 在 WebUI 显示三组件状态、支持刷新，并在会话清理时丢弃状态

## 3. 文档与验证

- [x] 3.1 更新产品架构、需求规范、traceability、provider matrix 和本地运行手册
- [x] 3.2 运行 format、typecheck、lint、目标测试、完整测试和 OpenSpec strict
- [ ] 3.3 用真实 ASQ-3、真实体检、无关文档与一份公开知识资料完成人工端到端验收
