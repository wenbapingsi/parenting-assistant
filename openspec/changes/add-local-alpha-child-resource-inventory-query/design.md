## Context

D2.1 当前把玩具/图书读取绑定到成长事件语义。这样适合回答“最近玩得怎么样”，却不能回答“已经保存
了什么”。库存事实来自玩具或图书的活动档案本身，不依赖事件；事件不存在只能说明尚无已记录行为，
不能让已保存档案从库存清单消失。

## Intent and Read Semantics

本地分类器增加三个窄意图：

- `toy_inventory`：只读活动玩具档案；
- `book_inventory`：只读活动图书档案；
- `mixed_inventory`：在同一个全局预算内读取两类活动档案。

三者的 selector 都是 `inventory`。可识别的表达包括“有哪些玩具和书”“家里有什么绘本”“列出已经
保存的玩具”。写操作、推荐/选购、普通育儿建议、健康问题和文档上传继续在库存路径之外。当前 Alpha
只有一个家庭和当前单宝宝；句子中的宝宝昵称只是自然语言，不是客户端 authority 或 selector 坐标。

## Selection and Deterministic Reply

selector 继续通过服务端 principal 访问当前家庭，并跨两类资源最多返回五个 `active` 档案。已归档、
已删除、未保存 catalog 候选以及另一家庭记录全部排除。顺序必须由本机代码稳定决定；混合结果也共享
同一个五项预算，不能先给每类各五项。

库存来源允许 `events=[]`，不因没有事件而返回 `no_match`。本机代码只使用资源类型、名称和必要有界
元数据形成确定性 `local_policy` 清单；它不调用 generation provider，也不把档案投影给模型。只有活动
档案总数为零时才是 `no_match`，repository 失败仍是 `unavailable`；这两个状态也继续使用固定本地策略
回答，不调用 generation 或知识服务。

## Fact Boundaries

库存档案只证明家庭在产品中保存了一个活动条目。提示合同和固定回退文案必须区分：

- `已保存/持有`：库存查询可陈述；
- `玩过/读过`：必须来自对应日期事件；
- `理解/完成/掌握`：必须来自更窄的事件或目标分析路径，且现有规则仍禁止自动升级为掌握结论。

因此库存回答不得把书名清单描述成宝宝已读书目，也不得把玩具清单描述成已玩、已完成挑战或已掌握的
能力。缺少事件可以说明“本次仅查询库存、未据此确认使用记录”，不能虚构否定事实。

## Provenance and Replay

本变更复用现有加密 `childResourceContext`，扩展 intent/selector 枚举，并允许每个库存 source 的事件列表
为空。每个实际采用来源仍保存 kind、内部 ID、exact version 和有界名称快照；公开投影不返回内部 ID。
`retrieved | no_match | unavailable`、幂等重放、刷新和重启语义不变；所有库存状态都固定保存
`usedForGeneration=false`，公开 API/UI 映射为 `disclosure=not_disclosed`。

历史 turn 不从当前库存反推或补写。档案后续改名、归档或删除时，旧来源显示保存时快照，但不会让旧
turn 再进入后续 provider 历史。新查询只读取当时仍为 active 的档案。

## API and WebUI

不新增库存 API；会话端点继续返回严格的 nullable `childResourceContext`。来源面板对库存 intent 使用
“家庭已保存资料”语义，显示类型、名称、版本和未向 provider 披露状态，不显示虚假的事件日期或事件
数量。最多五项的结果应明确是本轮有界选择，不承诺完整导出。

UI 不提供通过聊天修改库存的按钮。登录、退出、账号切换、会话过期、重试和迟到响应仍沿用现有来源
状态清理与 generation fence。

## Privacy, Failure, and External Calls

- principal、家庭和宝宝范围全部由服务端现有会话决定；客户端不能提交这些坐标。
- 普通问题不读取 repository；明确库存问题也只读必要活动档案。
- generation provider、catalog、资源照片理解、联网搜索、AnythingLLM/RAGFlow 和其他知识引擎调用数
  保持为零；库存 `retrieved` 也不例外。
- 无匹配和读取不可用保持可区分，日志只记录 intent、状态、数量和耗时区间，不记录名称或内部 ID。

## Alternatives

### 把库存问题当作最近进度问题

拒绝。没有事件的已保存档案会消失，并把“持有”和“使用”错误合并。

### 让模型自行调用成长资源列表 API

拒绝。工具式自由读取会绕过窄意图、全局数量预算、turn provenance 和确定性失败策略。

### 把库存投影给当前聊天模型再生成清单

拒绝。清单只是有界结构化档案名称，代码可以确定性回答；调用模型会增加家庭数据披露、成本和把“已
保存”误写成“已使用”的风险。

### 返回家庭全部档案

拒绝。当前会话路径保持最多五项的隐私与 token 预算；完整管理和查询仍由成长资源页面承担。
