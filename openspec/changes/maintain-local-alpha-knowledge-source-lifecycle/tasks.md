## 1. 目录与 provider 状态机

- [x] 1.1 catalog v1→v2 无损升级，增加永久治理开关、record revision 和同步/清理状态
- [x] 1.2 实现 draft CAS 删除、共享对象引用检查和受限 orphan GC
- [x] 1.3 实现先撤回、后外部清理、失败持久化及幂等重试
- [x] 1.4 实现 AnythingLLM exact 检查、Workspace detach、全局永久删除与终态复查
- [x] 1.5 实现当前 published 的哈希复核和幂等重建

## 2. API 与 WebUI

- [x] 2.1 增加原件下载、删除/撤回、同步检查、重建和清理重试 API
- [x] 2.2 所有 mutation 增加 admin/CSRF/exact revision/明确确认门禁和固定错误映射
- [x] 2.3 资料卡显示业务/同步状态及中文操作，妻子只读且不泄露内部坐标
- [x] 2.4 增加 operation-owned timeout、退出/换账号 abort 和迟到响应 fence
- [x] 2.5 撤回最后一份 published 后保持受管零候选，不回退 legacy 检索

## 3. 验证与文档

- [x] 3.1 覆盖升级、CAS、共享原件、重启恢复、provider commit-unknown 和 unrelated-doc negative 测试
- [x] 3.2 覆盖 API authority/CSRF/冲突与 WebUI 刷新/账号隔离合同
- [x] 3.3 更新需求、架构、数据保留、provider matrix、traceability、README 和本地验收手册
- [x] 3.4 通过 typecheck、lint、format、完整测试与 OpenSpec strict validation
- [ ] 3.5 在固定 ARM64 AnythingLLM 上完成 publish→retrieve→check→rebuild→withdraw→retry attended canary
