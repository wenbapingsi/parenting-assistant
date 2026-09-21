## 1. 健康上下文与来源（阶段 B1）

- [x] 1.1 扩展发育、生长测量、出牙和历史体检意图/安全规则，补齐关闭健康回答时零 provider 调用回归
- [x] 1.2 在会话层按能力与意图延迟读取体检，在 agent 层按 safety 结果二次最小化 provider context
- [x] 1.3 为 turn 增加加密体检版本来源、重放一致性和 v1/v2 envelope 向后兼容
- [x] 1.4 在会话 API 与 WebUI 显示体检来源标签，覆盖 schema 与资产测试
- [x] 1.5 新增本地 Alpha 实验性健康回答开关，默认开启、可在启动环境关闭，并在 WebUI 显示状态
- [x] 1.6 为 MiniMax JSON/schema 格式失败增加一次同供应商有界修复，第二次失败保持严格回退

## 2. 统一资料导入（阶段 B2）

- [x] 2.1 定义与供应商无关的 extract/classify/map/evidence/review 契约和 schema adapter 注册表
- [x] 2.2 复用 ASQ-3 与体检 adapter，新增一次解析的资料类型识别 API
- [x] 2.3 新增 WebUI“导入资料”入口，自动路由到证据预填表单，未知类型保留手工选择
- [x] 2.4 记录字段级接受/修改/拒绝反馈，为别名和 schema 优化提供可导出样本

## 3. 成长视图（阶段 B3）

- [ ] 3.1 增加多阶段 ASQ-3 五领域时间线，只展示已确认数据和原始分区
- [ ] 3.2 增加体格测量与 ASQ 同屏筛选，不自动推断诊断或因果关系

## 4. 文档与验证

- [x] 4.1 更新产品架构、需求、traceability、provider matrix 与真实数据测试手册
- [x] 4.2 运行 OpenSpec strict、focused tests、typecheck、lint、format 和完整测试
- [ ] 4.3 用本地 WebUI 验证健康门控、普通咨询零体检来源、历史来源标签和现有上传回归
- [x] 4.4 重启本地服务并验证 B2 统一入口、自动/手工目标控件和浏览器零脚本错误
