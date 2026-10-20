## Why

当前生成模型可以正确读取宝宝资料、玩具和图书记录，但偶尔会把输入上下文中的内部字段名或枚举值原样
写进回答，例如 `confirmedChildFacts`、`childResourceContext`、`observationStage`、`listening` 和
`exploring`。这些词属于实现协议，不是家长日常沟通语言；直接展示既难理解，也会让内部 schema 泄漏到
产品文案。单靠提示词不能保证不同供应商始终遵守，因此需要在生成约束之外增加本机确定性兜底。

## What Changes

- generation prompt 明确要求只用中文日常词汇描述已确认宝宝资料、家庭成长记录、阅读方式、观察阶段和
  理解信号，不得复述 JSON 字段名、上下文对象名或原始枚举值。
- 在 Agent 结构化回答校验成功后、保存和公开回答前，对 `conclusion`、`explanation`、`actions`、
  `observe` 和 `escalation` 中已登记的内部词汇执行本机确定性中文化；不再调用模型，也不改变 intent、
  risk、来源或其他机器字段。
- 建立覆盖所有当前 model-visible 上下文字段和枚举的中文词汇表，并用合同测试保证以后新增字段或枚举时
  必须同步提供面向家长的中文说法。
- 宝宝昵称、玩具名称、书名、作者名和家长自定义的挑战、目标、备注等业务内容是受保护原文；即使它们
  恰好包含英文或与枚举同名，也不得被翻译、重写或截断。
- 保持诊断、掌握程度、来源披露和数据读取边界不变；本变更只改善回答表达，不增加事实、不改变证据。

## Capabilities

### New Capabilities

- `local-alpha-natural-language-reply-localization`：生成约束、本机词汇中文化、业务名称保护和覆盖率验收。

### Modified Capabilities

- 无。API schema、资源 provenance、数据库字段和供应商结构化输出契约保持不变；本变更只作用于最终
  面向成员显示和保存的回答正文。

## Non-goals

- 翻译用户输入、书名、玩具名称、作者名、昵称或家长自定义文字
- 把所有英文品牌、专有名词、ISBN、日期或数字强制翻译成中文
- 改名数据库字段、公开 API 字段、加密 turn envelope 或 WebUI 测试诊断代码
- 用第二次模型调用润色回答，或在中文化过程中补充、删减和重新推断家庭事实
- 借中文化把一次家长观察升级为“已经掌握”、发育结论或医学结论

## Dependencies

- 现有 generation provider 的严格结构化 `AgentDecision` 输出合同
- 当前宝宝资料、ASQ-3、体检、公开知识和成长资源的 model-visible 最小投影
- 本机回答持久化与 workspace API 返回路径

## Rollout Assumptions

- 当前范围是受监督 loopback Alpha 的中文家庭对话；内部协议仍可继续使用稳定英文 key 和枚举。
- 自动化测试使用含内部词汇的模拟模型回答证明本机兜底，不把真实供应商一次成功回答当作充分证据。
- 真实 Qwen/Minimax/GLM/Kimi 等已配置供应商仍需各完成至少一次人工走查，确认书名和昵称保持原样。

## Breaking-change Impact

没有 API 或数据库 breaking change。相同 provider 原始回答经过本机中文化后，成员看到并保存的回答正文会
变化；intent、risk、reply source、知识/资源 provenance、幂等坐标和供应商绑定保持不变。已有历史回答不
追溯改写。
