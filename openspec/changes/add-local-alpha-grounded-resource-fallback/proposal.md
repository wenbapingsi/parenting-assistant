## Why

玩具/图书进度问题已经能够读取家庭记录，但真实模型仍可能返回未闭合 JSON、字段不符合 schema、意图
漂移或过长回答。当前 WebUI 会把这些情况统一替换成“重新发送或切换模型”，即使本轮已经安全地读取到
玩耍/阅读事件，家长仍看不到刚刚确认存在的记录。反复重试既不能保证供应商下一次格式正确，也让
“系统里明明有记录”看起来像检索失败。

同时，“小蛮最近玩具玩的怎样/好不好”属于最近家庭观察回顾，应使用 `brief` 的 80–160 字目标和
320 字硬上限；“怎样做/怎样培养”才是需要行动建议的 `guided`。这两个边界需要在同一修复中固定，
避免口语词既影响资料路由又把回答密度分错。

## What Changes

- 将明确询问宝宝近期玩具/图书表现的“怎样、怎么样、好不好”问法固定为 `brief`；带“怎样做、怎样
  培养、如何引导”等行动语义的问法继续使用 `guided`。
- 当非健康成长资源请求已经取得 `retrieved` 上下文并实际尝试 generation provider，而最终因为供应商
  结构无效、超时/不可用、意图不一致或回答展示硬上限失败时，用同一份已授权最小投影生成确定性的
  本地短答。短答只采用资源名、最新事件日期和白名单观察阶段；不复制自由 `notes`、玩法/阅读方式、
  理解信号或挑战/目标文字，也不把单次观察升级为“已掌握/已理解”。
- 已匹配资源但没有事件时，明确区分“已找到档案”和“暂无玩耍/阅读观察”，不把无事件解释为没有
  该玩具/图书，也不调用第二个供应商。
- 保留 `provider_fallback` 回复来源、原内部失败码和 `provider_context` 披露状态，证明 provider 已被
  尝试且家庭记录已经进入 generation adapter。WebUI 对新确定性成长资源回退展示已保存的有用答复，
  不再用通用重试文案覆盖；旧的通用 fallback 历史仍按原错误展示。
- 将经过 JSON/schema 解析失败的 `invalid_output` 与通过结构校验但违反回答展示硬上限的
  `presentation_limit_exceeded` 分开记录。两者公开 API 继续折叠为 `provider_response_invalid`，不保存、
  返回或记录供应商原始正文。

## Capabilities

### New Capabilities

- 无。

### Modified Capabilities

- `local-alpha-child-resource-conversation-context`：为已经披露给 generation adapter 的有界家庭记录增加
  失败后确定性短答，并固定来源、证据边界、取消/未知异常边界与历史展示语义。
- `local-alpha-scenario-aware-answer-style`：固定口语进度回顾的 `brief` 路由，并把结构无效与展示超限拆为
  两个内部失败原因。

## Non-goals

- 用本地短答替代健康/风险回答、安全后置拒绝、认证/配置错误、`rate_limited`、供应商明确拒绝、调用方取消、
  `PROVIDER_ABORTED` 或未知程序异常
- 在没有 `retrieved` 成长资源上下文、没有实际 generation 尝试或库存清单本地路径上伪造 provider
  fallback
- 把事件备注、自定义挑战/目标、外部 catalog 内容或未选记录复制进本地答复
- 根据一次或多次家庭观察自动判断掌握、发育达标、ASQ 分数或医学结论
- 静默切换模型、再次调用模型总结失败输出，或持久化供应商原始无效正文
- 追溯重写既有通用 fallback turn 的回复正文或来源

## Dependencies

- D2.1/D2.2 的有界 `childResourceContext`、受控事件投影和加密 turn provenance
- `add-local-alpha-scenario-aware-concise-replies` 的五档回答策略与完整结构硬上限
- 现有 `provider_fallback`、内部 failure code、公开 failure code 映射及 WebUI 历史渲染

## Rollout Assumptions

- 当前范围仍是受监督 loopback 本地 Alpha 的中文文字会话和单宝宝家庭语义。
- 确定性回退只使用本轮已经授权并投影给 adapter 的同一份成长资源上下文，不新增资料读取或外发。
- 当前自动化范围覆盖回答策略、允许/排除失败矩阵、无事件、受控枚举中文化、自由备注隔离、名称净化与
  最终安全校验、公开错误折叠及 Web 固定前缀分类单元合同。即时 POST、历史刷新、精确重放、服务重启和
  真实 provider/家庭记录的浏览器组合仍属于未完成的 tasks 3.4 / 4.4，不能由这些自动化结果代替。

## Breaking-change Impact

公开 API 的回复来源和失败码没有 breaking change：新内部 `presentation_limit_exceeded` 与
`invalid_output` 都映射为既有 `provider_response_invalid`。`0015` 兼容扩展内部 turn CHECK 与清除账本
迁移身份，旧行无需改写；已有新码证据时 down 失败关闭。新 turn 可能在来源仍为 `provider_fallback` 时
展示一段可用的本地家庭记录短答；旧通用 fallback turn 保持原错误展示和幂等重放内容。
