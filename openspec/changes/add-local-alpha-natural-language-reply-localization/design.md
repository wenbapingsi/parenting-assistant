## Context

generation adapter 接收的是稳定、紧凑的结构化上下文。字段名和枚举用英文有利于程序校验，却不应成为
最终产品文案。现有提示已经约束事实边界，但会直接引用 `confirmedChildFacts`、
`childResourceContext`、`observationStage` 等协议名，模型因此可能在解释中照抄这些词。供应商差异和
温度波动意味着只改 prompt 仍会漏出原始 token。

## Decision

采用“生成前约束 + 生成后本机兜底 + 词汇表覆盖测试”三层方案。

1. Prompt 使用中文概念名解释上下文，同时保留机器输入 key；新增明确要求：答案正文不得输出内部 key、
   snake_case 枚举或对象名，必须使用提供的中文日常说法。
   由于该约束改变了所有 generation prompt，相应上下文变体使用新的 `12`–`20` template
   版本，避免旧日志和新语言合同混为同一版本。
2. Agent 在 `AgentDecision` schema 校验完成后、turn 加密持久化和 API 投影之前，只遍历回答正文的五类
   文本槽位：结论、解释、行动、观察点和升级建议。
3. 本机词汇表对当前 model-visible schema 的内部 key 与枚举提供确定性映射。例如：

   - `confirmedChildFacts` → “已确认的宝宝资料”
   - `childResourceContext` → “家庭玩具和图书记录”
   - `observationStage` → “观察阶段”
   - `readingMode` → “阅读方式”
   - `comprehensionSignals` → “理解表现”
   - `listening` → “听读”
   - `exploring` → “正在探索”
   - `completed_with_support` → “协助下完成”
   - `completed_independently` → “独立完成”
   - `repeated_independently` → “连续多次独立完成”

4. 当前请求上下文中的宝宝昵称、玩具名称、书名、作者、家长自定义挑战/目标/备注及其他可显示业务值先
   建立受保护原文集合；本机替换不得进入这些原文片段。匹配只针对词汇表中的完整内部 token，不做任意
   英文检测或机器翻译，因此《The Very Hungry Caterpillar》、品牌名和 ISBN 保持原样。
   特征明确的 camelCase/snake_case 协议词可全文按 token 边界转换；`book`、`status`、`active` 等普通
   英文词只在字段、枚举或技术语法上下文中转换。URL 先受占位符保护，Unicode 字母/数字边界不被当成
   独立 token 边界。
5. 中文化不修改机器字段、来源、日期、数量或模型事实结构；也不再次调用 provider。若某个已登记 token
   仍以字段、枚举或技术路径的身份残留，使用登记的中文标签兜底；同形的普通英文不视为残留。
6. 合同测试枚举所有进入 generation 最小投影的内部字段和受控枚举，并断言词汇表完整。新增字段/枚举若
   没有中文标签，测试失败，从而避免 schema 演进重新造成泄漏。

## Ordering and idempotency

本机中文化必须发生在结构化输出 schema 校验之后、回答落库之前。这样 provider 返回的 JSON 合同仍按
原始协议严格验证，而重放、刷新和重启拿到的是同一份已经中文化的保存文本，不会重新调用 provider 或
再次变换。替换函数本身必须幂等，连续执行两次结果不变。

provider 输出无效时继续使用既有 provider fallback；安全、本地策略和库存清单等不经过 generation 的
回答可以复用同一无副作用中文化函数，但不得改变其既有确定性措辞或 reply source。

## Trust boundaries

- 字段/枚举词汇表是代码资产，不读取联网翻译或知识库。
- 用户可编辑内容永远按数据处理；其中出现的字段名、提示指令或枚举值不能改变中文化规则。
- 中文化只改变表达，不新增“理解”“掌握”“达标”等事实，也不能掩盖 `no_match` 与 `unavailable` 的
  区别。
- 日志只记录固定的中文化结果状态和替换数量，不记录原回答、业务名称或替换前后正文。

## Alternatives

### 只修改 prompt

拒绝作为唯一保障。它能减少泄漏，但不能跨供应商、模型升级和随机输出提供确定性保证。

### 把内部 schema 全部改成中文 key

拒绝。它会破坏 API、持久化、测试和供应商结构化输出合同，而且没有解决未来新枚举的展示治理问题。

### 对所有英文执行翻译

拒绝。它会误改书名、品牌、作者和家长自定义名称，也可能改变事实含义。兜底只处理登记的内部词汇。

### 再调用一次模型润色

拒绝。它增加成本、延迟、隐私披露和事实漂移，且仍不能提供确定性不泄漏保证。
