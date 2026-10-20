## Why

家庭已经保存玩耍事件后，用户用日常口语询问“小蛮最近玩具玩的怎么样”或“小蛮最近玩具玩的怎样”，
分类器仍可能把它当作普通咨询。现有玩具进度规则最初漏掉中文口语里常见的“的/得”混用；第一次补丁
覆盖“怎么样”后又漏掉同义的“怎样”。结果都是玩具 repository 没有被读取，模型上下文中没有已有
事件，回答因此可能错误声称“没有记录”。

## What Changes

- 将“玩具玩的怎么样/怎样/如何/好不好”和“最近玩玩具怎么样/怎样”等明确问法识别为 `toy_progress`；包含
  “最近”等时间词且没有具体资源指向时使用 `recent` selector。
- 保持读取门禁狭窄：“这个玩具是怎么玩的”“玩具市场怎么样”等玩法、市场或泛咨询不得读取家庭
  玩具记录。
- 增加意图与会话集成回归，证明用户原句会读取当前家庭活动玩具的最近玩耍事件、投影给当前已批准
  generation provider，并保存实际采用的来源坐标。
- 不迁移、不重写也不重新生成现有玩耍事件或历史回答；本变更只修复新问题的只读路由。

## Capabilities

### New Capabilities

- 无。

### Modified Capabilities

- `local-alpha-child-resource-conversation-context`：补齐明确玩具进度意图的自然中文表达覆盖，同时维持
  原有私有资料读取门禁、事件上限和来源保存边界。

## Non-goals

- 从普通玩法、购买、推荐、市场或健康咨询中推测用户想读取家庭记录
- 查询已归档玩具、跨家庭资料或超过既有五个资源/五条事件预算
- 修改、补造或删除已有玩具、挑战、能力关联和玩耍事件
- 追溯修改已经保存的错误回答，或绕过 generation provider 的现有批准要求

## Dependencies

- D2.1 玩具进度意图、`recent` selector、活动玩具和玩耍事件只读 projection
- 现有加密 `childResourceContext` turn provenance 与家庭数据 generation 批准边界

## Rollout Assumptions

- 当前仍是 loopback 本地 Alpha 和单宝宝家庭语义。
- 修复后的新问题会读取既有活动玩具及最近事件；已有历史回答保持原样，需要用户重新发送问题。
- 自动化回归不代替使用当前真实家庭记录和真实 generation provider 的浏览器人工验收。

## Breaking-change Impact

没有 API、数据库或持久化 schema 变化。此前落入普通咨询的少量明确玩具进度问法现在会携带
`childResourceContext` 并遵循 D2.1 的 generation 与来源披露语义；非资源问题仍不读取家庭资料。
