## Why

阶段 A 已经让本地 Alpha 具备真实供应商、宝宝档案、ASQ-3 和体检资料的独立测试闭环，
但“资料被模型实际使用”的边界仍不完整：发育/生长问题可能被误判成普通咨询，体检数据会在
健康回答关闭时被提前读取，历史回答也无法证明用了哪一版体检记录。独立的 ASQ 与体检上传
入口还会随着文档类型增加而继续分裂。

阶段 B 将真实数据测试从“功能可用”推进到“来源可解释、上下文最小化、文档流程可扩展”。

## What Changes

- 扩展中文健康意图和安全规则，覆盖发育、生长、身高体重、头围、出牙及“上次体检”等常见提问；健康回答
  未启用时，这些请求在本地停止，不调用真实模型。
- 只有健康回答已启用且本轮明确属于健康意图时，才读取并向供应商投影最新已确认体检；普通
  咨询不再读取体检存储。
- 在加密的 turn request envelope 中保存本轮体检版本及 `usedForGeneration`，并在 API 与 WebUI
  显示来源标签；旧 envelope 继续可读，不新增明文健康列。
- 建立统一资料导入契约与 Web 入口：一次解析、自动识别业务 schema、展示字段级证据、人工确认后
  才写入；首批复用现有 ASQ/体检 adapter，并支持未知类型手工选择及字段反馈导出。
- 为没有协议级 JSON Schema 保证的 MiniMax M3 增加一次有界同供应商格式修复，严格 schema、总超时、
  数据最小化和不跨供应商回退边界保持不变。
- 更新产品架构、需求、traceability 与真实数据测试手册。

## Capabilities

### New Capabilities

- `local-alpha-real-data-loop`: 面向真实资料的意图门控、最小上下文、turn 级来源与可扩展文档
  导入闭环。

## Non-goals

- 在本阶段启用诊断、处方、剂量计算或自动医疗结论
- 未经人工核对自动保存 OCR/模型输出
- 把原始报告、文件名、OCR 全文或评估结论发送给对话模型
- 本首批立即实现所有未来文档 schema、批量上传或后台异步队列

## Rollout Assumptions

- 本地 Alpha 继续保持 loopback-only、attended、`productionReady=false`。
- `alpha:web` 的本地实验开关 `PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED` 默认设为 `true`，
  操作者可在启动环境显式设为 `false` 恢复本地拒绝；该开关不影响其他 composition。
- 已存在的 v1/v2 加密 turn envelope 必须保持可读。
