## Why

本地 Alpha 已经能保存、修改草稿并确认 ASQ-3 和健康体检报告，但已确认报告仍不可修正。
发现转录错误、补充清晰原件或纠正报告时，家长只能停用旧报告后新建一份与之无关的报告。
系统因此无法证明“哪一版修正了哪一版”，妻子确认时也看不到结构化差异，趋势、
最新体检选择和新对话也没有显式的“当前有效版本”边界。

本变更为两种已注册结构化报告增加同一套不可变修正链。它保留旧版和旧回答的精确
来源，同时让新趋势、最新读取和新选择只使用已经经过差异复核的当前版。

## What Changes

- 增加有序迁移 `0017_local_pilot_structured_document_lineage`，在 ASQ-3/体检共用的
  受保护物理关系上新增 `lineage_root_id`、`corrects_id`、`revision_number` 和 `is_current`。
- 现有每一行都回填为自己的独立 root，不按阶段、日期、文件名或内容相似度猜测修正关系。
- ASQ-3 和体检各自增加“创建修正版”操作：只能以精确的 `confirmed + is_current`
  版本为 parent，并随请求提交已经修改的严格业务字段及可选替换原件。服务端验证并解密旧
  payload/原件，再用新报告 ID 的认证上下文重新加密；不把明文返回浏览器或发送给 provider，
  且 payload 与 source 都未变化时不保存空 correction draft。
- correction draft 继续复用既有严格 draft PATCH，可保留重加密原件或明确替换一份新原件。
- 服务端从前驱与 correction draft 的严格 schema payload 计算 typed diff，并单独表达原件是否变化。
  只有妻子/家庭主理人携带 `reviewedCorrectionDiff: true` 才能确认非空修正。
- 确认在同一事务内锁定 child 指向的当前 parent 和精确 child，只把 parent 切为
  `is_current=false`，并使 child 成为唯一的 `confirmed + is_current`。parent 的 status、version、
  payload、确认时间和更新时间保持不变。
- ASQ-3 趋势、体检测量/最新读取和任何新对话选择都只纳入 `is_current` 的已确认行。
  旧 turn 保留原来的精确报告 ID/version，不重写、不猜测 lineage、不自动跳到 successor。
- 一旦形成已确认修正链，既有单行永久删除路由必须失败关闭；本阶段不提供整链删除。

## Capabilities

### Modified Capabilities

- `local-alpha-asq3-reports`：增加 ASQ-3 修正草稿、不可变 lineage、typed diff 和当前趋势选择。
- `local-alpha-health-exam-lifecycle`：增加体检修正草稿、差异确认和 current-only 测量/最新读取。
- `local-alpha-asq3-report-deletion`：禁止单独删除已确认修正链节点。
- `local-alpha-health-exam-deletion`：禁止单独删除已确认修正链节点。
- `local-alpha-management-console`：增加修正入口、链式历史、typed diff 复核和 current 标识。
- `local-alpha-conversation-workspace`：新请求只采用 current 报告，旧 exact provenance 保持不变。

## Non-goals

- 旧 profile observation 向原生成长日志的人工迁移
- 知识资料删除、AnythingLLM 外部文档删除/重建索引或失败对账
- 持久导入/审核队列、批量导入、后台 OCR 作业、通知或跨设备任务状态
- 通用 DocumentTypeAdapter、通用文档纠错平台或新报告 schema
- 由 OCR/生成模型自动修改、确认或选择家庭事实
- 对现有独立报告按日期、阶段或内容自动回填 lineage
- 整链删除、恢复旧 current、业务行墓碑或 WAL/备份擦除证明
- 生长百分位、ASQ 自动评分、诊断、跨表单原始分数趋势推断或新 RAG 能力

## Dependencies

- `0010` 建立的共用物理关系与不可变 `document_type/schema_id`
- ASQ-3 和体检现有 PAF2 payload/source、draft PATCH、妻子确认、停用和乐观版本合同
- `0016_local_pilot_child_growth_journals` 之后的 exact migration ledger、FORCE RLS、purge 和 offline evidence
- 现有 ASQ-3 绑定 provenance 与体检逐 turn 来源；本变更不从历史正文推测来源

## Rollout Assumptions

- 先部署可读 lineage 字段且能处理 current-only 选择的 runtime，再在 Web 开放“创建修正版”。
- 迁移本身不解密 report/source，也不更改现有 lifecycle；它只为每行建立独立 root 并从
  已有 status 确定初始 `is_current`。
- 同阶段复测继续是多个独立 lineage；`is_current` 是“每条 lineage 的当前有效版”，不是
  “每个月龄/日期全局只有一份报告”。
- 妻子确认修正版前，parent 仍是唯一 current 事实；draft 不进入趋势、最新选择或模型上下文。

## Breaking-change Impact

本地数据库 exact contract 前进到 `0017`，报告列表/详情响应增加严格 lineage/current/diff 字段，
确认 correction draft 的请求增加必填 `reviewedCorrectionDiff: true`。旧 exact-shape 客户端需要同步
升级。一旦创建了非 root lineage，down migration 必须失败关闭，
不能通过丢弃 lineage 把修正版降级成彼此无关的报告。
