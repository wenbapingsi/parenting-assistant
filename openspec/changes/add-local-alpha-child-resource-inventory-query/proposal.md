## Why

家庭已经保存了玩具和图书后，当前 D2.1 仍只识别“最近玩过/读过、完成得怎么样、理解了什么”等成长
进度问题。像“小蛮有哪些书和玩具”“家里保存了哪些绘本”这样的库存问题没有事件语义，因此会落入
普通咨询，系统无法用已保存档案作答。结果容易让用户误以为资料没有保存，或把“已保存”与“已玩过、
已读过、已掌握”混为一谈。

## What Changes

- 新增 `toy_inventory | book_inventory | mixed_inventory` 三种明确只读库存意图，selector 固定为
  `inventory`。
- 库存查询读取当前家庭最多合计五个 `active` 玩具/图书档案；即使档案没有任何玩耍或阅读事件，也能
  作为已保存资料返回。
- 已归档档案不进入新库存回答；当前 Alpha 继续使用单家庭、单宝宝语义，不把宝宝昵称当作浏览器可提交
  的家庭或宝宝坐标。
- 复用现有 `childResourceContext` 加密 turn provenance、状态和来源 UI；库存来源允许 `events=[]`，仍保存
  实际采用的资源类型、ID、版本和名称快照。
- 由本机代码生成确定性 `local_policy` 清单；不调用 generation provider、不把档案投影给模型，turn 固定
  `usedForGeneration=false`，公开披露固定为 `not_disclosed`。
- 强制区分“家庭已保存/持有”和“宝宝已玩过/读过/理解/掌握”。库存回答不得从存在一个档案推导任何
  使用或能力事实。
- 保持全链路只读，不调用 generation provider、catalog、联网搜索、AnythingLLM/RAGFlow，也不创建、
  更新、归档或删除档案。

## Capabilities

### New Capabilities

- `local-alpha-child-resource-inventory-query`：明确库存问题下，对家庭已保存活动玩具和图书的有界只读
  检索、确定性本地回答、来源保存与回放。

### Modified Capabilities

- `local-alpha-child-resource-conversation-context`：在既有进度意图之外接受三种库存意图，并允许来源没有
  成长事件。
- `local-alpha-conversation-workspace`：复用既有加密 `childResourceContext` 保存库存来源快照。
- `local-real-text-alpha`：来源面板把“已保存资料”与事件型“成长记录”语义明确区分。

## Non-goals

- 证明宝宝玩过某个玩具、读过或理解某本书，或自动判定“掌握”
- 查询已归档资料、跨家庭资料、多宝宝归属，或在一次回答中返回完整无限清单
- 从聊天创建、修改、归档、恢复或删除玩具、图书和成长事件
- 为库存查询调用外部 catalog、联网搜索、知识引擎或其他供应商
- 新增库存表、搜索索引、同步任务、导出或推荐能力

## Dependencies

- 已完成的独立玩具/图书 repository、活动/归档生命周期和家庭 RLS
- 已完成的 D2.1 有界资源 selector、加密 turn provenance 和来源面板
- 现有会话认证、活动成员 authority 与固定本地策略回答

## Rollout Assumptions

- 当前仍是受监督 loopback Alpha，只支持一个家庭中的当前单宝宝。
- 家庭资料只有在明确库存意图命中后才进入本机确定性清单；它不进入生成边界，普通咨询仍保持零读取。
- 每轮最多合计五个活动档案。回答和来源面板需要说明这是有界结果，不能暗示五项就是家庭全部库存。
- 自动化测试不能替代真实丈夫/妻子账号和现有家庭档案的人工验收；本路径不依赖真实 generation provider。

## Breaking-change Impact

现有 `childResourceContext.intent` 严格枚举增加三个值，selector 增加 `inventory`，且 `retrieved` 来源允许
零事件。库存 turn 固定 `usedForGeneration=false`，公开披露为 `not_disclosed`。旧 turn 继续原样解码；
数据库表和 migration 不变。任何严格校验该上下文的 Agent、会话、API、WebUI、离线归档/恢复和测试都
必须同时更新。
