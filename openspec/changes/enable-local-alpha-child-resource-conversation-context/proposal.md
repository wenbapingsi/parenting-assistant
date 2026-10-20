## Why

D1 已能分别维护家庭玩具、图书、挑战、目标和按日期发生的观察，但聊天仍被明确禁止读取这些记录。
因此助手无法回答“这个拼图最近完成得怎么样”“最近读过哪些书”或“这本书有哪些可核对的理解表现”。
D2.1 需要先打通一条有界、可回放且来源透明的读取链路，同时避免把家庭观察升级成发育诊断、年龄达标
或模型自行推断的“掌握”。本阶段只读取活动玩具/图书 identity 和按日期事件，不读取 D1 已保存的能力
关联、挑战或阅读/理解目标。

## What Changes

- 增加本地玩具进度、图书阅读和图书理解意图；普通咨询和健康意图保持零读取。
- 仅在明确意图下，从产品 PostgreSQL repository 读取最多五个匹配资源及有界近期事件；家庭私有记录
  不进入 AnythingLLM 或其他知识引擎。
- 把活动资源 identity 与本轮选中的按日期事件作为独立结构化生成上下文，明确区分家长观察与联网资料/
  模型推断；不允许模型把次数、事件阶段或理解信号解释成诊断、ASQ 分数或年龄达标证明。
- 将本轮实际使用的资源、版本和事件来源作为加密 turn provenance 保存；即时返回、幂等重放、刷新和
  重启必须恢复同一来源，而不是按当前资料反推历史。
- WebUI 在回答旁显示确定性的“家庭记录”徽标和可展开来源说明；来源显示由本地代码生成，不依赖模型
  自报，也不公开内部 ID、备注原文或外部 URL。
- 明确归档、删除、stop-use 和旧对话再利用边界，避免已经删除的资源通过既有 turn 再次进入后续模型
  上下文。

## Capabilities

### New Capabilities

- `local-alpha-child-resource-conversation-context`：明确资源意图下的有界家庭记录读取、生成投影、逐 turn
  来源保存和 WebUI 回放。

### Modified Capabilities

- `local-alpha-child-resource-library`：D1 的零读取边界升级为 D2.1 明确意图下的有界只读投影。
- `local-alpha-conversation-workspace`：每轮增加兼容旧记录的加密玩具/图书来源 provenance。
- `local-real-text-alpha`：回答旁增加实际家庭记录使用状态和可展开来源说明。

## Non-goals

- 根据玩具或阅读记录诊断发育、生成 ASQ 分数或判定宝宝达到年龄标准
- 根据事件次数自动升级挑战阶段、理解程度、目标完成状态或“掌握”结论
- 从聊天自动创建、修改或删除玩具、图书、目标、挑战和成长事件
- 将家庭私有资源、事件、用户问题或来源 provenance 上传到 AnythingLLM/RAGFlow
- D2.1 内实现跨全部历史的统计趋势、标准化成长评分、购买推荐、提醒或主动回访
- D2.1 内实现来源深链接、逐句 citation、导出或多宝宝检索

## Dependencies

- 已完成的 D1.1 独立玩具/图书 repository、事件时间线、RLS/PAF2、删除与 purge 边界
- 已完成的成员私有 conversation workspace、加密 turn envelope、幂等重放和来源徽标
- 现有 Agent 本地安全/健康意图门禁、严格 generation context 和 provider/model 固定绑定

## Rollout Assumptions

- 当前仍是 attended、单家庭、单宝宝、loopback Alpha，`productionReady=false`。
- D1.1/D1.2 的真实中国大陆玩具、中文童书和上游查询验收尚未完成；D2.1 自动化测试不能替代该门槛。
- D2.1 只读取家庭已经人工保存的记录，不把 catalog 候选或外部搜索结果当成宝宝事实。
- 最小来源 UI 是 D2.1 的真值要求；可跳转来源详情和更丰富的引用浏览仍留给后续阶段。

## Breaking-change Impact

新 turn 将保存一个可选、版本化的玩具/图书上下文来源；旧 turn 兼容读取为空，不根据当前 repository
补写或猜测。会话 API 响应增加严格的删减来源投影，WebUI 同步校验。实现可能需要扩展加密 request
envelope 和 migration/离线证明，但不会重写既有玩具、图书、报告或对话正文。真实 generation provider
只有在本地明确资源意图命中后，才可能收到最小家庭记录投影；原有 provider 审批不因此自动扩大。
